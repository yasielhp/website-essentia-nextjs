import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { createRateLimiter } from "@/lib/campaigns/rate-limit";
import {
  ADMIN,
  agentHarness,
  OTHER_ADMIN,
  promptRow,
  TOKEN,
} from "./agent-harness";
import { costCents } from "./cost";
import { SEED_PROMPT_VERSION, seedPromptBody } from "./prompt";
import type * as SuggestModule from "./suggest";
import type { SuggestError } from "./suggest";
import { SUGGEST_MAX_TOKENS } from "./suggest-prompt";
import type {
  AgentModel,
  ModelRequest,
  ModelResult,
  ModelStopReason,
  TokenUsage,
  TranscriptEntry,
} from "./types";

/**
 * «Sugerir un cambio», run for real (the gate, the model's phase, the save)
 * with the session check, the database and the MODEL replaced. Nothing here
 * can reach a network: the model is a script and `fetch` is a trap.
 *
 * Under test: WHO (administrators only), what it refuses BEFORE spending
 * anything (a bad input, no key, a brake, a correction that is not one, a
 * prompt that changed since the screen read it, the day's cap), what it WRITES
 * (the proposal as a new draft, the old draft archived and never overwritten,
 * nothing published, the spending as an entry the cap can see) and that a call
 * the model billed is recorded whatever came back.
 */

const h = agentHarness();
let m: typeof SuggestModule;
let prompts: typeof import("./prompts");
let playground: typeof import("./playground");

const realFetch = globalThis.fetch;
let savedKey: string | undefined;

beforeAll(async () => {
  globalThis.fetch = (() => {
    throw new Error("the network is forbidden in these tests");
  }) as unknown as typeof fetch;
  savedKey = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  await h.install();
  m = await import("./suggest");
  prompts = await import("./prompts");
  playground = await import("./playground");
});
afterAll(() => {
  h.uninstall();
  globalThis.fetch = realFetch;
  if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = savedKey;
});

const MODEL_ID = "claude-opus-5-5";
const DAY = "2026-12-07T10:00:00.000Z";
const F1 = "f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1";
const F2 = "f2f2f2f2-f2f2-4f2f-8f2f-f2f2f2f2f2f2";
const GOOD = "f3f3f3f3-f3f3-4f3f-8f3f-f3f3f3f3f3f3";
const SESSION = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const usageOf = (over: Partial<TokenUsage> = {}): TokenUsage => ({
  inputTokens: 3000,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 900,
  ...over,
});
const CALL_COST = costCents(MODEL_ID, usageOf()).cents;

function reply(
  text: string,
  stopReason: ModelStopReason = "end_turn",
): ModelResult {
  return {
    ok: true,
    response: {
      content: [{ type: "text", text }],
      stopReason,
      stopCategory: null,
      model: MODEL_ID,
      attempts: [{ model: MODEL_ID, usage: usageOf() }],
      fellBack: false,
    },
  };
}

const proposal = (summary: string, prompt: string) =>
  `<resumen>\n${summary}\n</resumen>\n<prompt>\n${prompt}\n</prompt>`;

function scripted(
  ...steps: (ModelResult | ((request: ModelRequest) => ModelResult))[]
): AgentModel & { requests: ModelRequest[] } {
  const requests: ModelRequest[] = [];
  return {
    id: MODEL_ID,
    requests,
    async complete(request) {
      requests.push(request);
      const step = steps[requests.length - 1] ?? steps[steps.length - 1];
      if (!step) throw new Error("the script is empty");
      return typeof step === "function" ? step(request) : step;
    },
  };
}

function ticking(start = DAY) {
  let at = Date.parse(start);
  return () => {
    const now = new Date(at);
    at += 1000;
    return now;
  };
}

const trace = (tools: string[] = [], result = "{}") => ({
  model: MODEL_ID,
  iterations: [],
  toolCalls: tools.map((name, i) => ({
    id: `t${i}`,
    name,
    input: {},
    result,
    isError: false,
    latencyMs: 1,
  })),
  usage: usageOf(),
  costCents: 1,
  priceKnown: true,
  wouldHandOff: null,
  fellBack: false,
  stopReason: "end_turn" as const,
  stopCategory: null,
  latencyMs: 5,
});

const transcript = (
  question: string,
  answerText: string,
  tools: string[] = [],
  result?: string,
): TranscriptEntry[] => [
  { index: 0, role: "client", text: question, at: DAY },
  {
    index: 1,
    role: "agent",
    text: answerText,
    at: DAY,
    trace: trace(tools, result),
  },
];

function feedbackRow(
  id: string,
  over: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    session_id: SESSION,
    message_index: 1,
    rating: "bad",
    expected_text: "Te lo digo con la herramienta, sin inventar.",
    reason: "wrong_data",
    note: null,
    prompt_version: 2,
    context: {
      transcript: transcript("¿Cuánto cuesta?", "Son 80 euros."),
      persona: { kind: "fictional" },
      prompt_hash: "hash",
    },
    source: "playground",
    status: "open",
    created_by: ADMIN,
    created_at: "2026-12-07T09:00:00.000Z",
    ...over,
  };
}

const PUBLISHED_BODY = "Texto publicado.";
const DRAFT_BODY = "Texto del borrador.";

function tablesWith(extra: Record<string, Record<string, unknown>[]> = {}) {
  return {
    whatsapp_agent_prompts: [
      promptRow({ version: 1, status: "published", body: PUBLISHED_BODY }),
      promptRow({
        version: 2,
        status: "draft",
        body: DRAFT_BODY,
        updated_at: "2026-12-07T08:00:00.123Z",
      }),
    ],
    whatsapp_agent_feedback: [
      feedbackRow(F1),
      feedbackRow(F2, { expected_text: "Otra." }),
    ],
    ...extra,
  };
}

const rows = (table: string) => h.store.tables[table] ?? [];
const draftRows = () =>
  rows("whatsapp_agent_prompts").filter((row) => row.status === "draft");

/** What the screen holds: `view.expected`, read as the screen reads it. */
async function expectedNow() {
  const read = await prompts.readPromptsCore(TOKEN);
  if (!read.ok) throw new Error("could not read the prompt");
  return read.view.expected;
}

type Deps = NonNullable<Parameters<typeof SuggestModule.suggestChangeCore>[2]>;
function deps(model: AgentModel, over: Partial<Deps> = {}): Deps {
  return {
    model,
    now: ticking(),
    limiter: createRateLimiter({ max: 100, windowMs: 60_000 }),
    env: {},
    ...over,
  };
}

const IDS = [F1, F2];
async function ask(
  model: AgentModel,
  over: Partial<Deps> = {},
  input: Record<string, unknown> = {},
) {
  return m.suggestChangeCore(
    TOKEN,
    { feedbackIds: IDS, expected: await expectedNow(), ...input },
    deps(model, over),
  );
}

beforeEach(() => h.reset(tablesWith()));

// ---------------------------------------------------------------------------
// Who
// ---------------------------------------------------------------------------

describe("who may ask for a suggestion", () => {
  test("no token is `forbidden`, and nothing is read, written or run", async () => {
    const model = scripted(reply(proposal("x", "Texto nuevo.")));
    const reply1 = await m.suggestChangeCore(
      null,
      { feedbackIds: IDS, expected: await expectedNow() },
      deps(model),
    );
    expect(reply1).toEqual({ ok: false, error: "forbidden" });
    expect(model.requests).toEqual([]);
    expect(rows("whatsapp_agent_playground_sessions")).toEqual([]);
  });

  test.each(["staff", "partner", "client", null])(
    "a %s is `forbidden`, the same answer as no token",
    async (role) => {
      const expected = await expectedNow();
      h.store.log.length = 0;
      h.role = role;
      const model = scripted(reply(proposal("x", "Texto nuevo.")));
      expect(
        await m.suggestChangeCore(
          TOKEN,
          { feedbackIds: IDS, expected },
          deps(model),
        ),
      ).toEqual({ ok: false, error: "forbidden" });
      expect(model.requests).toEqual([]);
      expect(h.store.log).toEqual([]);
    },
  );

  test("the door asks for administrators only, for the gate and for the save", async () => {
    const model = scripted(reply(proposal("x", "Texto nuevo.")));
    const expected = await expectedNow();
    h.asked = [];
    await m.suggestChangeCore(
      TOKEN,
      { feedbackIds: IDS, expected },
      deps(model),
    );
    expect(h.asked).toEqual([
      { token: TOKEN, allowed: ["admin"] },
      { token: TOKEN, allowed: ["admin"] },
    ]);
  });

  test("a session check that never answers is a `timeout` and the model is not called", async () => {
    const model = scripted(reply(proposal("x", "Texto nuevo.")));
    h.authHangs = true;
    expect(
      await m.suggestChangeCore(
        TOKEN,
        {
          feedbackIds: IDS,
          expected: { draftVersion: 2, draftUpdatedAt: DAY, latestVersion: 2 },
        },
        { ...deps(model), deadlineMs: 30 },
      ),
    ).toEqual({ ok: false, error: "timeout" });
    expect(model.requests).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// What it refuses before spending anything
// ---------------------------------------------------------------------------

describe("what is refused before the model is asked", () => {
  async function refused(
    input: unknown,
    error: SuggestError,
    over: Partial<Deps> = {},
  ) {
    const model = scripted(reply(proposal("x", "Texto nuevo.")));
    const before = JSON.stringify(h.store.tables);
    const out = await m.suggestChangeCore(TOKEN, input, deps(model, over));
    expect(out).toEqual({ ok: false, error });
    expect(model.requests).toEqual([]);
    // Nothing was written: no draft, no entry of spending.
    expect(JSON.stringify(h.store.tables)).toBe(before);
  }

  test.each([
    ["no ids", (e: unknown) => ({ feedbackIds: [], expected: e })],
    [
      "more ids than a call may read",
      (e: unknown) => ({
        feedbackIds: Array.from(
          { length: 11 },
          (_, i) => `f1f1f1f1-f1f1-4f1f-8f1f-${String(i).padStart(12, "0")}`,
        ),
        expected: e,
      }),
    ],
    ["a repeated id", (e: unknown) => ({ feedbackIds: [F1, F1], expected: e })],
    [
      "an id that is no uuid",
      (e: unknown) => ({ feedbackIds: ["x"], expected: e }),
    ],
    [
      "another key",
      (e: unknown) => ({ feedbackIds: IDS, expected: e, source: "real" }),
    ],
    ["no expectation", () => ({ feedbackIds: IDS })],
    [
      "an expectation that does not add up",
      () => ({
        feedbackIds: IDS,
        expected: { draftVersion: 2, draftUpdatedAt: null, latestVersion: 2 },
      }),
    ],
  ])("%s is `invalid`", async (_name, make) => {
    await refused(make(await expectedNow()), "invalid");
  });

  test("not a body at all is `invalid`", async () => {
    await refused(null, "invalid");
    await refused("hola", "invalid");
  });

  test("with no key it says so before reading anything", async () => {
    const expected = await expectedNow();
    h.store.log.length = 0;
    const out = await m.suggestChangeCore(
      TOKEN,
      { feedbackIds: IDS, expected },
      // No model handed in, and the environment has no key.
      { now: ticking(), env: {} },
    );
    expect(out).toEqual({ ok: false, error: "not_configured" });
    expect(
      h.store.log.some((q) => q.table.startsWith("whatsapp_agent_feedback")),
    ).toBe(false);
  });

  test("a brake per administrator: past it, `rate_limited`", async () => {
    const limiter = createRateLimiter({ max: 1, windowMs: 60_000 });
    const model = scripted(reply(proposal("x", "Texto nuevo.")));
    expect((await ask(model, { limiter })).ok).toBe(true);
    h.reset(tablesWith());
    expect(await ask(model, { limiter })).toEqual({
      ok: false,
      error: "rate_limited",
    });
    expect(model.requests).toHaveLength(1);
  });

  test("a correction that does not exist is `not_found`", async () => {
    const expected = await expectedNow();
    await refused(
      { feedbackIds: [F1, "99999999-9999-4999-8999-999999999999"], expected },
      "not_found",
    );
  });

  test("a «Bien» is not a correction, and neither is a «Mal» with nothing said", async () => {
    h.reset(
      tablesWith({
        whatsapp_agent_feedback: [
          feedbackRow(F1),
          feedbackRow(GOOD, {
            rating: "good",
            expected_text: null,
            reason: null,
          }),
        ],
      }),
    );
    const expected = await expectedNow();
    await refused({ feedbackIds: [F1, GOOD], expected }, "not_a_correction");
  });

  test("a prompt that changed since the screen read it is `stale`, and nothing is spent", async () => {
    const expected = await expectedNow();
    // Somebody saved the draft meanwhile.
    h.store.tables.whatsapp_agent_prompts![1]!.updated_at =
      "2026-12-07T09:30:00.000Z";
    await refused({ feedbackIds: IDS, expected }, "stale");
    // And a draft the screen did not have.
    h.reset(tablesWith());
    const withDraft = await expectedNow();
    await refused(
      {
        feedbackIds: IDS,
        expected: { ...withDraft, draftVersion: null, draftUpdatedAt: null },
      },
      "stale",
    );
  });

  test("when the day's cap is reached the model is not asked", async () => {
    h.reset(
      tablesWith({
        whatsapp_agent_playground_sessions: [
          {
            id: SESSION,
            created_by: OTHER_ADMIN,
            prompt_version: 1,
            prompt_source: "draft",
            prompt_hash: "h",
            persona: { kind: "fictional" },
            transcript: [],
            turns: 0,
            cost_cents: 500,
            created_at: DAY,
            updated_at: DAY,
          },
        ],
      }),
    );
    const expected = await expectedNow();
    await refused({ feedbackIds: IDS, expected }, "daily_cap");
  });
});

// ---------------------------------------------------------------------------
// What it writes
// ---------------------------------------------------------------------------

describe("a suggestion that works", () => {
  test("the proposal is a NEW draft, the old draft is archived and nothing is published", async () => {
    const model = scripted(
      reply(proposal("Cambio uno.\nCambio dos.", "Texto nuevo del agente.")),
    );
    const out = await ask(model);
    if (!out.ok) throw new Error(`refused: ${out.error}`);

    const all = rows("whatsapp_agent_prompts");
    expect(all).toHaveLength(3);
    const byVersion = (v: number) => all.find((row) => row.version === v)!;
    // The published prompt is untouched.
    expect(byVersion(1)).toMatchObject({
      status: "published",
      body: PUBLISHED_BODY,
    });
    // The administrator's own draft stays in the history, archived, its words kept.
    expect(byVersion(2)).toMatchObject({
      status: "archived",
      body: DRAFT_BODY,
    });
    // The proposal is the draft, with the next number and who it came from.
    expect(byVersion(3)).toMatchObject({
      status: "draft",
      body: "Texto nuevo del agente.",
      note: "Suggested from 2 corrections",
      created_by: ADMIN,
      published_at: null,
    });
    // The answer is the prompt as it now is.
    expect(out.view.draft).toMatchObject({
      version: 3,
      body: "Texto nuevo del agente.",
    });
    expect(out.view.published).toMatchObject({ version: 1 });
    expect(out.view.expected.latestVersion).toBe(3);
    expect(out.previousBody).toBe(DRAFT_BODY);
    expect(out.summary).toBe("Cambio uno.\nCambio dos.");
    expect(out.corrections).toBe(2);
  });

  test("with only a live prompt the proposal is a draft over it, and nothing is archived", async () => {
    h.reset(
      tablesWith({
        whatsapp_agent_prompts: [
          promptRow({ version: 1, status: "published", body: PUBLISHED_BODY }),
        ],
      }),
    );
    const out = await ask(scripted(reply(proposal("Hecho.", "Texto nuevo."))));
    if (!out.ok) throw new Error(`refused: ${out.error}`);
    const all = rows("whatsapp_agent_prompts");
    expect(all.map((row) => [row.version, row.status])).toEqual([
      [1, "published"],
      [2, "draft"],
    ]);
    // What it rewrote was the live text.
    expect(out.previousBody).toBe(PUBLISHED_BODY);
  });

  test("with nothing saved yet it rewrites the seed and saves version 1 as the draft", async () => {
    h.reset(tablesWith({ whatsapp_agent_prompts: [] }));
    const model = scripted(reply(proposal("Hecho.", "Texto nuevo.")));
    const out = await ask(model);
    if (!out.ok) throw new Error(`refused: ${out.error}`);
    expect(out.previousBody).toBe(seedPromptBody());
    expect(
      rows("whatsapp_agent_prompts").map((row) => [
        row.version,
        row.status,
        row.body,
      ]),
    ).toEqual([[SEED_PROMPT_VERSION, "draft", "Texto nuevo."]]);
    expect(model.requests[0]!.messages[0]!.content).toContain(
      "Eres el asistente automático",
    );
  });

  test("what the model is asked: no tools, room for a whole prompt, the corrections as data, no tool results", async () => {
    h.reset(
      tablesWith({
        whatsapp_agent_feedback: [
          feedbackRow(F1, {
            context: {
              transcript: transcript(
                "¿Qué citas tengo?",
                "Tienes una cita el lunes.",
                ["my_bookings"],
                '{"bookings":[{"service":"CITA-SECRETA-DE-LUCIA"}]}',
              ),
              persona: {
                kind: "contact",
                contact_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
              },
              prompt_hash: "hash",
            },
          }),
          feedbackRow(F2),
        ],
      }),
    );
    const model = scripted(reply(proposal("Hecho.", "Texto nuevo.")));
    await ask(model);
    expect(model.requests).toHaveLength(1);
    const request = model.requests[0]!;
    expect(request.tools).toEqual([]);
    expect(request.maxTokens).toBe(SUGGEST_MAX_TOKENS);
    expect(request.timeoutMs).toBeGreaterThan(8_000);
    expect(request.system.every((block) => !block.cache)).toBe(true);
    const text = request.messages[0]!.content as string;
    expect(text).toContain(DRAFT_BODY);
    expect(text).not.toContain(PUBLISHED_BODY);
    expect(text).toContain('herramientas="my_bookings"');
    expect(text).toContain("Te lo digo con la herramienta");
    expect(text).not.toContain("CITA-SECRETA-DE-LUCIA");
    expect(text).not.toContain("cccccccc-cccc");
  });

  test("it records what the call cost as an entry the day's cap reads, and says it", async () => {
    const out = await ask(scripted(reply(proposal("Hecho.", "Texto nuevo."))));
    if (!out.ok) throw new Error(`refused: ${out.error}`);
    expect(out.usage.costCents).toBeCloseTo(CALL_COST, 8);
    expect(out.usage.dailyCapCents).toBe(500);
    const entries = rows("whatsapp_agent_playground_sessions");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      created_by: ADMIN,
      prompt_hash: playground.SPEND_ENTRY_HASH,
      turns: 0,
      transcript: [],
      persona: { kind: "fictional" },
    });
    expect(entries[0]!.cost_cents as number).toBeCloseTo(CALL_COST, 8);
    // The cap sums it, and the list of conversations leaves it out.
    const listed = await playground.listSessionsCore(TOKEN, deps(scripted()));
    if (!listed.ok) throw new Error("could not list");
    expect(listed.sessions).toEqual([]);
    expect(listed.budget.spentCents).toBeCloseTo(CALL_COST, 8);
  });

  test("a second suggestion on the same day is held to what the first spent", async () => {
    // A call that starts under the cap may end over it: the first is let in,
    // and what it spent closes the day.
    const env = { AGENT_PLAYGROUND_DAILY_CAP_CENTS: String(CALL_COST / 2) };
    const model = scripted(reply(proposal("Hecho.", "Texto nuevo.")));
    expect((await ask(model, { env })).ok).toBe(true);
    const second = await ask(model, { env });
    expect(second).toEqual({ ok: false, error: "daily_cap" });
    expect(model.requests).toHaveLength(1);
  });

  test("no turn can be run on the entry of spending, and nobody's conversation is touched", async () => {
    await ask(scripted(reply(proposal("Hecho.", "Texto nuevo."))));
    const entry = rows("whatsapp_agent_playground_sessions")[0]!;
    const turn = await playground.runTurnCore(
      TOKEN,
      { sessionId: entry.id, text: "hola" },
      deps(scripted(reply("hola"))),
    );
    expect(turn).toEqual({ ok: false, error: "prompt_changed" });
  });

  test("the corrections themselves are left as they were", async () => {
    const before = JSON.stringify(rows("whatsapp_agent_feedback"));
    await ask(scripted(reply(proposal("Hecho.", "Texto nuevo."))));
    expect(JSON.stringify(rows("whatsapp_agent_feedback"))).toBe(before);
  });
});

// ---------------------------------------------------------------------------
// What a call the model billed but did not make usable leaves behind
// ---------------------------------------------------------------------------

describe("when the model's answer is no use", () => {
  async function unusable(result: ModelResult, error: string) {
    const out = await ask(scripted(result));
    expect(out).toMatchObject({ ok: false, error });
    // No new draft, the old one as it was…
    expect(draftRows()).toHaveLength(1);
    expect(draftRows()[0]).toMatchObject({ version: 2, body: DRAFT_BODY });
    // …and the money is on record, and said.
    const entries = rows("whatsapp_agent_playground_sessions");
    expect(entries).toHaveLength(1);
    expect(entries[0]!.cost_cents as number).toBeCloseTo(CALL_COST, 8);
    return out;
  }

  test("a refusal", async () => {
    await unusable(reply("no", "refusal"), "refused");
  });
  test("an answer cut at the limit", async () => {
    await unusable(
      reply(proposal("a", "Texto a medias"), "max_tokens"),
      "max_tokens",
    );
  });
  test("an empty answer", async () => {
    await unusable(reply("   "), "empty_reply");
  });
  test("an answer that is not the two tags", async () => {
    await unusable(reply("Aquí tienes el texto nuevo."), "bad_format");
  });
  test("a text that is not plain text", async () => {
    await unusable(reply(proposal("a", "Texto\u0000malo")), "bad_format");
  });
  test("the same text back", async () => {
    await unusable(
      reply(proposal("Nada que cambiar.", DRAFT_BODY)),
      "no_change",
    );
  });
  test("an answer that is not one (it asked for a tool)", async () => {
    await unusable(reply("x", "tool_use"), "model_error");
  });

  test("the cost is in the answer, so the screen can say it", async () => {
    const out = await unusable(reply("no", "refusal"), "refused");
    expect(out).toMatchObject({ usage: { dailyCapCents: 500 } });
    expect(
      (out as { usage: { costCents: number } }).usage.costCents,
    ).toBeCloseTo(CALL_COST, 8);
  });

  test.each([
    ["not_configured", "not_configured"],
    ["rate_limited", "model_error"],
    ["overloaded", "model_error"],
    ["unauthorized", "model_error"],
    ["bad_request", "model_error"],
    ["timeout", "timeout"],
    ["failed", "model_error"],
  ] as const)(
    "a call to the model that failed (%s) is %s, and writes nothing",
    async (failure, error) => {
      const out = await ask(scripted({ ok: false, error: failure }));
      expect(out).toEqual({ ok: false, error });
      expect(draftRows()).toHaveLength(1);
      expect(rows("whatsapp_agent_playground_sessions")).toEqual([]);
    },
  );

  test("a model that throws is `failed`, never an exception", async () => {
    const model: AgentModel = {
      id: MODEL_ID,
      async complete() {
        throw new Error("boom");
      },
    };
    expect(await ask(model)).toEqual({ ok: false, error: "failed" });
    expect(draftRows()).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Races, and the time it has
// ---------------------------------------------------------------------------

describe("a prompt that changes while the model works", () => {
  test("the proposal is not written over it: `stale`, but the cost is recorded", async () => {
    const model = scripted(() => {
      // Somebody saves the draft while the model is thinking.
      h.store.tables.whatsapp_agent_prompts![1]!.updated_at =
        "2026-12-07T09:45:00.000Z";
      return reply(proposal("Hecho.", "Texto nuevo."));
    });
    const out = await ask(model);
    expect(out).toMatchObject({ ok: false, error: "stale" });
    expect(draftRows()).toHaveLength(1);
    expect(draftRows()[0]).toMatchObject({ version: 2, body: DRAFT_BODY });
    expect(rows("whatsapp_agent_prompts")).toHaveLength(2);
    expect(rows("whatsapp_agent_playground_sessions")).toHaveLength(1);
  });

  test("a new version written meanwhile is `stale` too", async () => {
    const model = scripted(() => {
      h.store.tables.whatsapp_agent_prompts!.push(
        promptRow({ version: 3, status: "archived", body: "otro" }),
      );
      return reply(proposal("Hecho.", "Texto nuevo."));
    });
    expect(await ask(model)).toMatchObject({ ok: false, error: "stale" });
    expect(draftRows()).toHaveLength(1);
  });

  test("another administrator signing in for the save is `forbidden`", async () => {
    const model = scripted(() => {
      h.userId = OTHER_ADMIN;
      return reply(proposal("Hecho.", "Texto nuevo."));
    });
    expect(await ask(model)).toMatchObject({ ok: false, error: "forbidden" });
    expect(draftRows()).toHaveLength(1);
  });
});

describe("the time it has", () => {
  test("a model that never answers ends as `timeout` at the wall, and writes nothing", async () => {
    const model: AgentModel = {
      id: MODEL_ID,
      complete: () => new Promise(() => {}),
    };
    const out = await ask(model, {
      timing: { budgetMs: 200, persistReserveMs: 50, overshootMs: 10 },
      minCallMs: 1,
    });
    expect(out).toEqual({ ok: false, error: "timeout" });
    expect(draftRows()).toHaveLength(1);
  });

  test("with too little time left the model is not even asked", async () => {
    const model = scripted(reply(proposal("Hecho.", "Texto nuevo.")));
    const out = await ask(model, {
      timing: { budgetMs: 5_000, persistReserveMs: 1_000, overshootMs: 1_000 },
    });
    expect(out).toEqual({ ok: false, error: "timeout" });
    expect(model.requests).toEqual([]);
  });

  test("the model's own timeout leaves room for the save", async () => {
    const model = scripted(reply(proposal("Hecho.", "Texto nuevo.")));
    await ask(model);
    // 60 s of the route, less the save's reserve and the overshoot.
    expect(model.requests[0]!.timeoutMs).toBeLessThanOrEqual(50_000);
    expect(model.requests[0]!.timeoutMs).toBeGreaterThan(40_000);
  });
});

describe("a spending that cannot be recorded", () => {
  test("the proposal that was paid for is still saved", async () => {
    h.reset(tablesWith(), (table, kind) =>
      table === "whatsapp_agent_playground_sessions" && kind === "insert"
        ? { data: null, error: { code: "XX000", message: "disk full" } }
        : undefined,
    );
    const out = await ask(scripted(reply(proposal("Hecho.", "Texto nuevo."))));
    expect(out).toMatchObject({ ok: true });
    expect(draftRows().map((row) => row.version)).toEqual([3]);
  });
});
