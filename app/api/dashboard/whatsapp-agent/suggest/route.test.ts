import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { NextRequest } from "next/server";
import {
  ADMIN,
  agentHarness,
  promptRow,
  TOKEN,
} from "@/lib/whatsapp/agent/agent-harness";
import type { AgentModel, ModelResult } from "@/lib/whatsapp/agent/types";

/**
 * The suggestion route, run for real (the request parsing, the role check, the
 * core behind it) with the session check, the database and the MODEL
 * replaced. It pins who gets in (an administrator with a bearer token, and
 * nobody else, however they fail to be one), what a body may hold, what comes
 * back, and the HTTP status of each way a suggestion can end. `fetch` is a trap
 * that throws: nothing here can call Anthropic or anybody else.
 */

const h = agentHarness();
const realFetch = globalThis.fetch;
let savedKey: string | undefined;
let savedCap: string | undefined;
let realModel: typeof import("@/lib/whatsapp/agent/model");
let configured = true;
let modelCalls = 0;
let nextAnswer: () => ModelResult = () => proposalOf("Texto nuevo.");

const fakeModel: AgentModel = {
  id: "claude-opus-5-5",
  async complete() {
    modelCalls++;
    return nextAnswer();
  },
};

const answerOf = (text: string, stopReason = "end_turn"): ModelResult => ({
  ok: true,
  response: {
    content: [{ type: "text", text }],
    stopReason: stopReason as "end_turn",
    stopCategory: null,
    model: "claude-opus-5-5",
    attempts: [
      {
        model: "claude-opus-5-5",
        usage: {
          inputTokens: 3000,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          outputTokens: 900,
        },
      },
    ],
    fellBack: false,
  },
});
const proposalOf = (prompt: string): ModelResult =>
  answerOf(`<resumen>\nHecho.\n</resumen>\n<prompt>\n${prompt}\n</prompt>`);

let route: typeof import("./route");
let prompts: typeof import("@/lib/whatsapp/agent/prompts");

beforeAll(async () => {
  globalThis.fetch = (() => {
    throw new Error("the network is forbidden in these tests");
  }) as unknown as typeof fetch;
  savedKey = process.env.ANTHROPIC_API_KEY;
  savedCap = process.env.AGENT_PLAYGROUND_DAILY_CAP_CENTS;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.AGENT_PLAYGROUND_DAILY_CAP_CENTS;
  await h.install();
  realModel = { ...(await import("@/lib/whatsapp/agent/model")) };
  mock.module("@/lib/whatsapp/agent/model", () => ({
    ...realModel,
    createAnthropicModel: () => fakeModel,
    // No key is stored in these tests' database: the server's own decides.
    agentApiKeyFromEnv: () => (configured ? "sk-ant-test-key" : null),
  }));
  prompts = await import("@/lib/whatsapp/agent/prompts");
  route = await import("./route");
});
afterAll(() => {
  mock.module("@/lib/whatsapp/agent/model", () => realModel);
  h.uninstall();
  globalThis.fetch = realFetch;
  if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = savedKey;
  if (savedCap === undefined)
    delete process.env.AGENT_PLAYGROUND_DAILY_CAP_CENTS;
  else process.env.AGENT_PLAYGROUND_DAILY_CAP_CENTS = savedCap;
});

const F1 = "f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1";
const GOOD = "f3f3f3f3-f3f3-4f3f-8f3f-f3f3f3f3f3f3";
const SESSION = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const AT = "2026-12-07T10:00:00.000Z";

const feedback = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  session_id: SESSION,
  message_index: 1,
  rating: "bad",
  expected_text: "Te lo digo con la herramienta.",
  reason: null,
  note: null,
  prompt_version: 1,
  context: {
    transcript: [
      { index: 0, role: "client", text: "¿Cuánto cuesta?", at: AT },
      {
        index: 1,
        role: "agent",
        text: "80 euros.",
        at: AT,
        trace: { toolCalls: [] },
      },
    ],
    persona: { kind: "fictional" },
    prompt_hash: "h",
  },
  source: "playground",
  status: "open",
  created_by: ADMIN,
  created_at: AT,
  ...over,
});

function tables() {
  return {
    whatsapp_agent_prompts: [
      promptRow({ version: 1, status: "published", body: "Publicado." }),
      promptRow({ version: 2, status: "draft", body: "Borrador." }),
    ],
    whatsapp_agent_feedback: [
      feedback(F1),
      feedback(GOOD, { rating: "good", expected_text: null }),
    ],
  };
}

beforeEach(() => {
  h.reset(tables());
  // The brake is per administrator and lives in the process: each test is
  // somebody new, so one test's calls never eat another's.
  h.userId = crypto.randomUUID();
  configured = true;
  modelCalls = 0;
  nextAnswer = () => proposalOf("Texto nuevo.");
  delete process.env.AGENT_PLAYGROUND_DAILY_CAP_CENTS;
});

const URL_OF_THE_ROUTE =
  "http://localhost/api/dashboard/whatsapp-agent/suggest";

function post(body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(URL_OF_THE_ROUTE, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
const asAdmin = { authorization: `Bearer ${TOKEN}` };
const json = async (response: Response) => response.json();

async function expectedNow() {
  const read = await prompts.readPromptsCore(TOKEN);
  if (!read.ok) throw new Error("could not read the prompt");
  return read.view.expected;
}
async function body(over: Record<string, unknown> = {}) {
  return { feedbackIds: [F1], expected: await expectedNow(), ...over };
}

describe("who gets in", () => {
  const FORBIDDEN = { ok: false, error: "forbidden" };

  test("with no Authorization header: 401, `forbidden`, not cached, and nothing is read", async () => {
    const input = await body();
    h.store.log.length = 0;
    const response = await route.POST(post(input));
    expect(response.status).toBe(401);
    expect(await json(response)).toEqual(FORBIDDEN);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(h.store.log).toEqual([]);
    expect(modelCalls).toBe(0);
  });

  test("a cookie is not a bearer token: the route has no cookie fallback", async () => {
    const response = await route.POST(
      post(await body(), { cookie: `essentia_access_token=${TOKEN}` }),
    );
    expect(response.status).toBe(401);
    expect(await json(response)).toEqual(FORBIDDEN);
  });

  test.each(["staff", "partner", "client"])(
    "a %s: 403 with the same body, and nothing is read or called",
    async (role) => {
      const input = await body();
      h.role = role;
      h.store.log.length = 0;
      const response = await route.POST(post(input, asAdmin));
      expect(response.status).toBe(403);
      expect(await json(response)).toEqual(FORBIDDEN);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(h.store.log).toEqual([]);
      expect(modelCalls).toBe(0);
    },
  );

  test("a token the server does not recognise: 401", async () => {
    const input = await body();
    h.role = null;
    const response = await route.POST(post(input, asAdmin));
    expect(response.status).toBe(401);
    expect(await json(response)).toEqual(FORBIDDEN);
  });

  test("the role is judged BEFORE the body is read: a broken body from a stranger is `forbidden`, not `invalid`", async () => {
    const response = await route.POST(
      post("{not json", { authorization: "Bearer " }),
    );
    expect(response.status).toBe(401);
    expect(await json(response)).toEqual(FORBIDDEN);
  });

  test("it asks for administrators and for nobody else", async () => {
    await route.POST(post({}, asAdmin));
    expect(h.asked[0]).toEqual({ token: TOKEN, allowed: ["admin"] });
  });

  test("only POST exists, and the platform may run it for a minute", () => {
    expect(route.maxDuration).toBe(60);
    expect(Object.keys(route).sort()).toEqual(["POST", "maxDuration"]);
  });
});

describe("what the body may hold", () => {
  test.each([
    ["not json", "{nope"],
    ["empty", ""],
    ["an array", "[]"],
    ["null", "null"],
    ["a string", '"hola"'],
    [
      "a body far over what ten ids need",
      `{"feedbackIds":["${"a".repeat(20_000)}"]}`,
    ],
  ])("%s: 400 `invalid`, and the model is not called", async (_name, input) => {
    const response = await route.POST(post(input, asAdmin));
    expect(response.status).toBe(400);
    expect(await json(response)).toEqual({ ok: false, error: "invalid" });
    expect(modelCalls).toBe(0);
  });

  test("an unknown key, no ids and a bad expectation are `invalid` too", async () => {
    for (const input of [
      await body({ source: "real" }),
      await body({ feedbackIds: [] }),
      await body({ expected: { draftVersion: 1 } }),
    ]) {
      const response = await route.POST(post(input, asAdmin));
      expect(response.status).toBe(400);
      expect(await json(response)).toEqual({ ok: false, error: "invalid" });
    }
    expect(modelCalls).toBe(0);
  });
});

describe("a suggestion", () => {
  test("200 with the draft it saved, what it replaced, the summary and what it cost; not cached", async () => {
    const response = await route.POST(post(await body(), asAdmin));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const out = await json(response);
    expect(Object.keys(out).sort()).toEqual([
      "corrections",
      "ok",
      "previousBody",
      "summary",
      "usage",
      "view",
    ]);
    expect(out).toMatchObject({
      ok: true,
      corrections: 1,
      summary: "Hecho.",
      previousBody: "Borrador.",
      view: { draft: { version: 3, body: "Texto nuevo.", status: "draft" } },
      usage: { dailyCapCents: 500 },
    });
    expect(out.usage.costCents).toBeGreaterThan(0);
    expect(modelCalls).toBe(1);
    // Nothing was published.
    expect(out.view.published.version).toBe(1);
    const stored = h.store.tables.whatsapp_agent_prompts!;
    expect(stored.filter((row) => row.status === "published")).toHaveLength(1);
  });

  test("the model's own words never leave in an error", async () => {
    nextAnswer = () => answerOf("Mi razonamiento es secreto", "end_turn");
    const response = await route.POST(post(await body(), asAdmin));
    expect(response.status).toBe(502);
    const text = JSON.stringify(await json(response));
    expect(text).not.toContain("secreto");
  });
});

describe("the status of each way it can end", () => {
  async function ends(status: number, error: string) {
    const response = await route.POST(post(await body(), asAdmin));
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const out = await json(response);
    expect(out).toMatchObject({ ok: false, error });
    return out;
  }

  test("a correction that is not there: 404", async () => {
    const response = await route.POST(
      post(
        await body({ feedbackIds: ["99999999-9999-4999-8999-999999999999"] }),
        asAdmin,
      ),
    );
    expect(response.status).toBe(404);
    expect(await json(response)).toEqual({ ok: false, error: "not_found" });
  });

  test("a «Bien» is not a correction: 409", async () => {
    const response = await route.POST(
      post(await body({ feedbackIds: [GOOD] }), asAdmin),
    );
    expect(response.status).toBe(409);
    expect(await json(response)).toEqual({
      ok: false,
      error: "not_a_correction",
    });
  });

  test("a prompt that changed since the screen read it: 409", async () => {
    const input = await body();
    h.store.tables.whatsapp_agent_prompts![1]!.updated_at =
      "2026-12-08T00:00:00.000Z";
    const response = await route.POST(post(input, asAdmin));
    expect(response.status).toBe(409);
    expect(await json(response)).toEqual({ ok: false, error: "stale" });
    expect(modelCalls).toBe(0);
  });

  test("the same text back: 409, and what it cost is said", async () => {
    nextAnswer = () => proposalOf("Borrador.");
    const out = await ends(409, "no_change");
    expect(out.usage.costCents).toBeGreaterThan(0);
  });

  test("the day's cap: 429", async () => {
    process.env.AGENT_PLAYGROUND_DAILY_CAP_CENTS = "0.5";
    // One call spends past it…
    expect((await route.POST(post(await body(), asAdmin))).status).toBe(200);
    // …and the next is refused before the model is asked.
    const calls = modelCalls;
    const response = await route.POST(post(await body(), asAdmin));
    expect(response.status).toBe(429);
    expect(await json(response)).toEqual({ ok: false, error: "daily_cap" });
    expect(modelCalls).toBe(calls);
  });

  test("no key: 503, before anything is read", async () => {
    configured = false;
    const input = await body();
    h.store.log.length = 0;
    const response = await route.POST(post(input, asAdmin));
    expect(response.status).toBe(503);
    expect(await json(response)).toEqual({
      ok: false,
      error: "not_configured",
    });
    expect(h.store.log.some((q) => q.table === "whatsapp_agent_feedback")).toBe(
      false,
    );
  });

  test("a refusal, an answer that is no prompt and a model that fails: 502", async () => {
    nextAnswer = () => answerOf("no", "refusal");
    await ends(502, "refused");
    nextAnswer = () => answerOf("Aquí tienes.");
    await ends(502, "bad_format");
    nextAnswer = () => ({ ok: false, error: "overloaded" });
    await ends(502, "model_error");
  });

  test("a model that took too long: 504", async () => {
    nextAnswer = () => ({ ok: false, error: "timeout" });
    await ends(504, "timeout");
  });

  test("a database that fails is 500 with none of its words", async () => {
    h.reset(tables(), (table) =>
      table === "whatsapp_agent_feedback"
        ? {
            data: null,
            error: { code: "XX000", message: "secret column name" },
          }
        : undefined,
    );
    const input = {
      feedbackIds: [F1],
      expected: { draftVersion: 2, draftUpdatedAt: AT, latestVersion: 2 },
    };
    const response = await route.POST(post(input, asAdmin));
    expect(response.status).toBe(500);
    const out = await json(response);
    expect(out).toEqual({ ok: false, error: "failed" });
    expect(JSON.stringify(out)).not.toContain("secret");
  });
});
