import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { ADMIN, agentHarness, OTHER_ADMIN, TOKEN } from "./agent-harness";
import { fakeAgentDb, type Answer } from "./fake-agent-db";
import type * as FeedbackModule from "./feedback";
import type { TranscriptEntry, TurnTrace } from "./types";

/**
 * The ratings of the agent's answers, run for real (the cores through their
 * doors) with the session check and the database replaced. What is under test:
 * WHO (administrators only, and only on their OWN conversations), that a
 * «Mal» cannot be saved without what the agent should have said (enforced on
 * the server, whatever the modal does), that the snapshot is built from the
 * conversation the server holds and never from what the browser sends, that
 * rating again replaces, and that a correction can be resolved, dismissed and
 * opened again and nothing is ever deleted.
 */

const h = agentHarness();
let f: typeof FeedbackModule;
let actions: typeof import("@/actions/whatsapp-agent");

beforeAll(async () => {
  await h.install();
  f = await import("./feedback");
  actions = await import("@/actions/whatsapp-agent");
});
afterAll(() => h.uninstall());

const SESSION = "5e5e5e5e-5e5e-45e5-85e5-5e5e5e5e5e5e";
const OTHERS_SESSION = "6f6f6f6f-6f6f-46f6-86f6-6f6f6f6f6f6f";
const MISSING = "99999999-9999-4999-8999-999999999999";
const CONTACT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const HASH = "0123456789abcdef";

const trace = (note = "t"): TurnTrace => ({
  model: "claude-opus-5-5",
  iterations: [],
  toolCalls: [
    {
      id: note,
      name: "list_services",
      input: {},
      result: '{"services":[]}',
      isError: false,
      latencyMs: 12,
    },
  ],
  usage: {
    inputTokens: 1,
    cacheReadTokens: 2,
    cacheWriteTokens: 0,
    outputTokens: 3,
  },
  costCents: 0.5,
  priceKnown: true,
  wouldHandOff: null,
  fellBack: false,
  stopReason: "end_turn",
  stopCategory: null,
  latencyMs: 10,
});

/** Three turns: lines 0 (client), 1 (agent), 2, 3, 4, 5. */
const transcript = (): TranscriptEntry[] =>
  [0, 1, 2].flatMap((turn) => [
    {
      index: turn * 2,
      role: "client" as const,
      text: `pregunta ${turn}`,
      at: "2026-12-07T10:00:00.000Z",
    },
    {
      index: turn * 2 + 1,
      role: "agent" as const,
      text: `respuesta ${turn}`,
      at: "2026-12-07T10:00:05.000Z",
      trace: trace(`call-${turn}`),
    },
  ]);

const sessionRow = (over: Record<string, unknown> = {}) => ({
  id: SESSION,
  created_by: ADMIN,
  prompt_version: 3,
  prompt_source: "draft",
  prompt_hash: HASH,
  persona: { kind: "contact", contact_id: CONTACT },
  transcript: transcript(),
  turns: 3,
  cost_cents: 1.5,
  created_at: "2026-12-07T09:59:00.000Z",
  updated_at: "2026-12-07T10:00:10.000Z",
  ...over,
});

beforeEach(() =>
  h.reset({
    whatsapp_agent_playground_sessions: [
      sessionRow(),
      sessionRow({ id: OTHERS_SESSION, created_by: OTHER_ADMIN }),
    ],
  }),
);

const feedback = () => h.store.tables.whatsapp_agent_feedback ?? [];
const bad = (over: Record<string, unknown> = {}) => ({
  sessionId: SESSION,
  messageIndex: 3,
  rating: "bad",
  expectedText: "Debería haber pasado la conversación a una persona.",
  ...over,
});
const good = (over: Record<string, unknown> = {}) => ({
  sessionId: SESSION,
  messageIndex: 3,
  rating: "good",
  ...over,
});

/** A clock that moves one second at each call. */
function ticking(start = "2026-12-07T11:00:00.000Z") {
  let at = Date.parse(start);
  return () => {
    const now = new Date(at);
    at += 1000;
    return now;
  };
}

// ---------------------------------------------------------------------------
// Who
// ---------------------------------------------------------------------------

describe("who may rate", () => {
  const FEEDBACK_ID = "7a7a7a7a-7a7a-47a7-87a7-7a7a7a7a7a7a";
  const calls: [string, (token: string | null) => Promise<unknown>][] = [
    ["rate", (t) => f.rateAgentMessageCore(t, bad())],
    ["list", (t) => f.listFeedbackCore(t, {})],
    ["read one", (t) => f.getFeedbackCore(t, FEEDBACK_ID)],
    [
      "set a status",
      (t) =>
        f.setFeedbackStatusCore(t, { id: FEEDBACK_ID, status: "resolved" }),
    ],
    ["the rate action", (t) => actions.rateAgentMessage(t, bad())],
    ["the list action", (t) => actions.listAgentFeedback(t, {})],
    ["the read action", (t) => actions.getAgentFeedback(t, FEEDBACK_ID)],
    ["the resolve action", (t) => actions.resolveAgentFeedback(t, FEEDBACK_ID)],
    ["the dismiss action", (t) => actions.dismissAgentFeedback(t, FEEDBACK_ID)],
    ["the reopen action", (t) => actions.reopenAgentFeedback(t, FEEDBACK_ID)],
  ];

  test.each(calls)(
    "%s: no token is `forbidden`, and nothing is read or written",
    async (_name, call) => {
      expect(await call(null)).toEqual({ ok: false, error: "forbidden" });
      expect(h.store.log).toEqual([]);
    },
  );

  test.each(["staff", "partner", "client", null])(
    "a %s is `forbidden` for every call, the same answer as no token",
    async (role) => {
      for (const [, call] of calls) {
        h.role = role;
        expect(await call(TOKEN)).toEqual({ ok: false, error: "forbidden" });
      }
      expect(h.store.log).toEqual([]);
      expect(feedback()).toEqual([]);
    },
  );

  test("the door asks for administrators, and for nobody else", async () => {
    await f.rateAgentMessageCore(TOKEN, good());
    expect(h.asked).toEqual([{ token: TOKEN, allowed: ["admin"] }]);
  });

  test("somebody else's conversation, and one that does not exist, are the same `not_found`", async () => {
    for (const sessionId of [OTHERS_SESSION, MISSING]) {
      expect(await f.rateAgentMessageCore(TOKEN, good({ sessionId }))).toEqual({
        ok: false,
        error: "not_found",
        field: "sessionId",
      });
    }
    expect(feedback()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// «Bien»
// ---------------------------------------------------------------------------

describe("a «Bien»", () => {
  test("is saved at once with nothing else: who, when, which prompt, and the conversation up to that answer", async () => {
    const reply = await f.rateAgentMessageCore(TOKEN, good(), {
      now: ticking(),
    });
    expect(reply.ok).toBe(true);
    expect(feedback()).toHaveLength(1);
    expect(feedback()[0]).toMatchObject({
      session_id: SESSION,
      message_index: 3,
      rating: "good",
      expected_text: null,
      reason: null,
      note: null,
      prompt_version: 3,
      source: "playground",
      status: "open",
      created_by: ADMIN,
      created_at: "2026-12-07T11:00:00.000Z",
    });
    if (!reply.ok) return;
    expect(reply.feedback).toMatchObject({
      sessionId: SESSION,
      messageIndex: 3,
      rating: "good",
      expectedText: null,
      mine: true,
      source: "playground",
    });
  });

  test("the snapshot holds the conversation UP TO the rated answer, with its traces, the persona and the prompt's hash, and nothing after", async () => {
    await f.rateAgentMessageCore(TOKEN, good({ messageIndex: 3 }));
    const context = feedback()[0]!.context as {
      transcript: TranscriptEntry[];
      persona: unknown;
      prompt_hash: string;
    };
    expect(context.transcript.map((line) => line.index)).toEqual([0, 1, 2, 3]);
    expect(context.transcript[3]).toMatchObject({
      role: "agent",
      text: "respuesta 1",
    });
    const agent = context.transcript[3]!;
    expect(agent.role === "agent" && agent.trace.toolCalls[0]!.name).toBe(
      "list_services",
    );
    expect(context.persona).toEqual({ kind: "contact", contact_id: CONTACT });
    expect(context.prompt_hash).toBe(HASH);
  });

  test("an optional note is kept, trimmed; an empty one is none", async () => {
    await f.rateAgentMessageCore(TOKEN, good({ note: "  perfecta  " }));
    expect(feedback()[0]!.note).toBe("perfecta");
    await f.rateAgentMessageCore(TOKEN, good({ note: "   " }));
    expect(feedback()[0]!.note).toBeNull();
  });

  test("it carries no correction and no reason: either is refused rather than dropped", async () => {
    expect(
      await f.rateAgentMessageCore(TOKEN, good({ expectedText: "algo" })),
    ).toEqual({ ok: false, error: "invalid", field: "expectedText" });
    expect(
      await f.rateAgentMessageCore(TOKEN, good({ reason: "tone" })),
    ).toEqual({ ok: false, error: "invalid", field: "reason" });
    expect(feedback()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// «Mal»
// ---------------------------------------------------------------------------

describe("a «Mal»", () => {
  test("is saved with what the agent should have said, trimmed, and its reason and note", async () => {
    const reply = await f.rateAgentMessageCore(
      TOKEN,
      bad({
        expectedText: "  Debería pasar a una persona.\nGracias.  ",
        reason: "should_hand_off",
        note: "  tercera vez  ",
      }),
    );
    expect(reply.ok).toBe(true);
    expect(feedback()[0]).toMatchObject({
      rating: "bad",
      expected_text: "Debería pasar a una persona.\nGracias.",
      reason: "should_hand_off",
      note: "tercera vez",
      status: "open",
    });
  });

  test("WITHOUT what it should have said it is refused, whatever else is sent: missing, null, blank, only spaces", async () => {
    for (const expectedText of [undefined, null, "", "   ", "\n\t \n"]) {
      const reply = await f.rateAgentMessageCore(
        TOKEN,
        bad({ expectedText, reason: "tone", note: "x" }),
      );
      expect(reply).toMatchObject({
        ok: false,
        error: "invalid",
        field: "expectedText",
      });
    }
    // A key that is simply absent.
    const without: Record<string, unknown> = bad();
    delete without.expectedText;
    expect(await f.rateAgentMessageCore(TOKEN, without)).toMatchObject({
      ok: false,
      error: "invalid",
      field: "expectedText",
    });
    expect(feedback()).toEqual([]);
  });

  test("at most 2000 characters, counted after trimming", async () => {
    expect(
      await f.rateAgentMessageCore(
        TOKEN,
        bad({ expectedText: "a".repeat(2001) }),
      ),
    ).toEqual({
      ok: false,
      error: "invalid",
      field: "expectedText",
      reason: "too_long",
    });
    expect(
      (
        await f.rateAgentMessageCore(
          TOKEN,
          bad({ expectedText: `  ${"a".repeat(2000)}  ` }),
        )
      ).ok,
    ).toBe(true);
    expect(feedback()[0]!.expected_text).toBe("a".repeat(2000));
  });

  test("plain text: a control character is refused, a line break and an emoji are not", async () => {
    for (const bad_ of ["a\u0000b", "a\u001bb", "a\u007fb", "a\u0085b"]) {
      expect(
        await f.rateAgentMessageCore(TOKEN, bad({ expectedText: bad_ })),
      ).toEqual({
        ok: false,
        error: "invalid",
        field: "expectedText",
        reason: "characters",
      });
    }
    const reply = await f.rateAgentMessageCore(
      TOKEN,
      bad({ expectedText: "Hola 😀\r\n<b>sí</b>" }),
    );
    expect(reply.ok).toBe(true);
    // Stored as it was written (nothing is escaped or stripped), line endings made `\n`.
    expect(feedback()[0]!.expected_text).toBe("Hola 😀\n<b>sí</b>");
  });

  test("the reason is one of the modal's, or none", async () => {
    for (const reason of [
      "wrong_data",
      "tone",
      "should_hand_off",
      "should_not_answer",
      "other",
      null,
    ]) {
      h.store.tables.whatsapp_agent_feedback = [];
      expect((await f.rateAgentMessageCore(TOKEN, bad({ reason }))).ok).toBe(
        true,
      );
      expect(feedback()[0]!.reason).toBe(reason);
    }
    for (const reason of ["rude", "", 3, "TONE"]) {
      expect(
        await f.rateAgentMessageCore(TOKEN, bad({ reason })),
      ).toMatchObject({ ok: false, error: "invalid", field: "reason" });
    }
  });

  test("a note over 2000 characters, or with a control character, is refused", async () => {
    expect(
      await f.rateAgentMessageCore(TOKEN, bad({ note: "x".repeat(2001) })),
    ).toMatchObject({ ok: false, field: "note", reason: "too_long" });
    expect(
      await f.rateAgentMessageCore(TOKEN, bad({ note: "x\u0000" })),
    ).toMatchObject({ ok: false, field: "note", reason: "characters" });
  });
});

// ---------------------------------------------------------------------------
// What may be rated, and who decides what is stored
// ---------------------------------------------------------------------------

describe("what is rated, and what the screen cannot decide", () => {
  test("only the agent's answers: a line of the client is `not_rateable`, a line that is not there is `not_found`", async () => {
    expect(
      await f.rateAgentMessageCore(TOKEN, good({ messageIndex: 2 })),
    ).toEqual({ ok: false, error: "not_rateable", field: "messageIndex" });
    expect(
      await f.rateAgentMessageCore(TOKEN, good({ messageIndex: 6 })),
    ).toEqual({ ok: false, error: "not_found", field: "messageIndex" });
    expect(feedback()).toEqual([]);
  });

  test("the position must be a whole, non-negative number", async () => {
    for (const messageIndex of [-1, 1.5, "1", null, NaN, undefined]) {
      expect(
        await f.rateAgentMessageCore(TOKEN, good({ messageIndex })),
      ).toMatchObject({ ok: false, error: "invalid", field: "messageIndex" });
    }
  });

  test("no key but its own: not the source, the author, the status, the version, the context", async () => {
    for (const extra of [
      { source: "real" },
      { created_by: OTHER_ADMIN },
      { createdBy: OTHER_ADMIN },
      { status: "resolved" },
      { promptVersion: 99 },
      { prompt_version: 99 },
      { context: { transcript: [] } },
      { id: "x" },
    ]) {
      expect(await f.rateAgentMessageCore(TOKEN, good(extra))).toMatchObject({
        ok: false,
        error: "invalid",
      });
    }
    expect(feedback()).toEqual([]);
  });

  test("the rating and the session are judged: an unknown rating, a session that is no uuid, input that is no object", async () => {
    for (const input of [
      good({ rating: "meh" }),
      good({ rating: undefined }),
      good({ sessionId: "nope" }),
      good({ sessionId: undefined }),
      null,
      "bad",
      [],
    ]) {
      expect(await f.rateAgentMessageCore(TOKEN, input)).toMatchObject({
        ok: false,
        error: "invalid",
      });
    }
    expect(h.store.log).toEqual([]);
  });

  test("the version and the hash are the conversation's, even after the prompt moved on", async () => {
    await f.rateAgentMessageCore(TOKEN, good({ messageIndex: 1 }));
    expect(feedback()[0]).toMatchObject({ prompt_version: 3 });
    expect(
      (feedback()[0]!.context as { prompt_hash: string }).prompt_hash,
    ).toBe(HASH);
  });
});

// ---------------------------------------------------------------------------
// Rating again
// ---------------------------------------------------------------------------

describe("rating the same answer again", () => {
  test("replaces the first rating: one row, whole, the same id", async () => {
    const now = ticking();
    await f.rateAgentMessageCore(TOKEN, good({ note: "bien" }), { now });
    const id = feedback()[0]!.id;
    await f.rateAgentMessageCore(
      TOKEN,
      bad({ expectedText: "otra cosa", reason: "tone" }),
      { now },
    );
    expect(feedback()).toHaveLength(1);
    expect(feedback()[0]).toMatchObject({
      id,
      rating: "bad",
      expected_text: "otra cosa",
      reason: "tone",
      note: null,
      created_at: "2026-12-07T11:00:01.000Z",
    });
  });

  test("a change from «Mal» to «Bien» clears the correction and the reason", async () => {
    await f.rateAgentMessageCore(
      TOKEN,
      bad({ reason: "wrong_data", note: "revisar" }),
    );
    await f.rateAgentMessageCore(TOKEN, good());
    expect(feedback()).toHaveLength(1);
    expect(feedback()[0]).toMatchObject({
      rating: "good",
      expected_text: null,
      reason: null,
      note: null,
    });
  });

  test("a correction that was resolved is open again: it is a new opinion", async () => {
    const first = await f.rateAgentMessageCore(TOKEN, bad());
    if (!first.ok) throw new Error("setup");
    await f.setFeedbackStatusCore(TOKEN, {
      id: first.feedback.id,
      status: "resolved",
    });
    expect(feedback()[0]!.status).toBe("resolved");
    await f.rateAgentMessageCore(TOKEN, bad({ expectedText: "mejor así" }));
    expect(feedback()[0]).toMatchObject({
      status: "open",
      expected_text: "mejor así",
    });
  });

  test("another answer of the same conversation is another rating", async () => {
    await f.rateAgentMessageCore(TOKEN, good({ messageIndex: 1 }));
    await f.rateAgentMessageCore(TOKEN, good({ messageIndex: 3 }));
    await f.rateAgentMessageCore(TOKEN, bad({ messageIndex: 5 }));
    expect(feedback().map((row) => row.message_index)).toEqual([1, 3, 5]);
  });

  test("a refused re-rating leaves the first one as it was", async () => {
    await f.rateAgentMessageCore(TOKEN, bad());
    const before = JSON.stringify(feedback());
    expect(
      await f.rateAgentMessageCore(TOKEN, bad({ expectedText: "" })),
    ).toMatchObject({ ok: false, error: "invalid" });
    expect(JSON.stringify(feedback())).toBe(before);
  });
});

// ---------------------------------------------------------------------------
// The list, one rating, and the status of a correction
// ---------------------------------------------------------------------------

describe("the corrections", () => {
  async function ratings() {
    const now = ticking();
    await f.rateAgentMessageCore(TOKEN, good({ messageIndex: 1 }), { now });
    await f.rateAgentMessageCore(
      TOKEN,
      bad({ messageIndex: 3, expectedText: "Segunda mal." }),
      { now },
    );
    await f.rateAgentMessageCore(
      TOKEN,
      bad({ messageIndex: 5, expectedText: "Tercera mal.", reason: "tone" }),
      { now },
    );
  }

  test("the list is the «Mal» ones by default, newest first, with the exchange each is about and no snapshot", async () => {
    await ratings();
    const reply = await f.listFeedbackCore(TOKEN, {});
    expect(reply.ok).toBe(true);
    if (!reply.ok) return;
    expect(reply.items.map((item) => item.messageIndex)).toEqual([5, 3]);
    expect(reply.items[0]).toMatchObject({
      rating: "bad",
      expectedText: "Tercera mal.",
      reason: "tone",
      agentText: "respuesta 2",
      clientText: "pregunta 2",
      contextLines: 6,
      mine: true,
      status: "open",
    });
    for (const item of reply.items) expect("context" in item).toBe(false);
    expect(reply.nextBefore).toBeNull();
  });

  test("by status and by rating, and `all` includes the «Bien»", async () => {
    await ratings();
    const [, second] = feedback();
    await f.setFeedbackStatusCore(TOKEN, {
      id: second!.id as string,
      status: "resolved",
    });
    const open = await f.listFeedbackCore(TOKEN, { status: "open" });
    const resolved = await f.listFeedbackCore(TOKEN, { status: "resolved" });
    const all = await f.listFeedbackCore(TOKEN, { rating: "all" });
    const goods = await f.listFeedbackCore(TOKEN, { rating: "good" });
    expect(open.ok && open.items.map((i) => i.messageIndex)).toEqual([5]);
    expect(resolved.ok && resolved.items.map((i) => i.messageIndex)).toEqual([
      3,
    ]);
    expect(all.ok && all.items.map((i) => i.messageIndex)).toEqual([5, 3, 1]);
    expect(goods.ok && goods.items.map((i) => i.messageIndex)).toEqual([1]);
  });

  test("it is the team's list: another administrator's corrections are in it, marked as not hers", async () => {
    await ratings();
    h.userId = OTHER_ADMIN;
    const reply = await f.listFeedbackCore(TOKEN, {});
    if (!reply.ok) throw new Error("expected a list");
    expect(reply.items).toHaveLength(2);
    expect(reply.items.every((item) => item.mine === false)).toBe(true);
    expect(reply.items[0]!.createdBy).toBe(ADMIN);
  });

  test("a page at a time: `limit`, and `nextBefore` for the page after it", async () => {
    await ratings();
    const first = await f.listFeedbackCore(TOKEN, { limit: 1 });
    if (!first.ok) throw new Error("expected a list");
    expect(first.items.map((i) => i.messageIndex)).toEqual([5]);
    expect(first.nextBefore).toBe(first.items[0]!.createdAt);
    const second = await f.listFeedbackCore(TOKEN, {
      limit: 1,
      before: first.nextBefore!,
    });
    if (!second.ok) throw new Error("expected a list");
    expect(second.items.map((i) => i.messageIndex)).toEqual([3]);
    expect(second.nextBefore).toBeNull();
  });

  test("the filter is strict", async () => {
    for (const input of [
      { status: "done" },
      { rating: "meh" },
      { limit: 0 },
      { limit: 51 },
      { limit: 1.5 },
      { before: "yesterday" },
      { extra: true },
      "x",
    ]) {
      expect(await f.listFeedbackCore(TOKEN, input)).toEqual({
        ok: false,
        error: "invalid",
        field: "filter",
      });
    }
    // No filter at all is the default one.
    expect((await f.listFeedbackCore(TOKEN, undefined)).ok).toBe(true);
    expect((await f.listFeedbackCore(TOKEN, null)).ok).toBe(true);
  });

  test("one rating is read with its snapshot; an unknown or malformed id is not", async () => {
    await ratings();
    const id = feedback()[1]!.id as string;
    const reply = await f.getFeedbackCore(TOKEN, id);
    expect(reply.ok).toBe(true);
    if (!reply.ok) return;
    expect(reply.feedback.expectedText).toBe("Segunda mal.");
    expect(reply.feedback.context.transcript).toHaveLength(4);
    expect(reply.feedback.context.prompt_hash).toBe(HASH);
    expect(await f.getFeedbackCore(TOKEN, MISSING)).toEqual({
      ok: false,
      error: "not_found",
      field: "id",
    });
    expect(await f.getFeedbackCore(TOKEN, "nope")).toMatchObject({
      ok: false,
      error: "invalid",
    });
  });

  test("resolve, dismiss and reopen change the status and nothing else", async () => {
    await ratings();
    const id = feedback()[1]!.id as string;
    const before = { ...feedback()[1]! };
    for (const [action, status] of [
      [actions.resolveAgentFeedback, "resolved"],
      [actions.dismissAgentFeedback, "dismissed"],
      [actions.reopenAgentFeedback, "open"],
    ] as const) {
      const reply = await action(TOKEN, id);
      expect(reply.ok && reply.feedback.status).toBe(status);
      expect(feedback()[1]).toEqual({ ...before, status });
    }
  });

  test("a status for a correction that is not there is `not_found`, and no row is made", async () => {
    expect(
      await f.setFeedbackStatusCore(TOKEN, { id: MISSING, status: "resolved" }),
    ).toEqual({ ok: false, error: "not_found", field: "id" });
    expect(feedback()).toEqual([]);
  });

  test("the status call is strict: no other column can ride along", async () => {
    await ratings();
    const id = feedback()[0]!.id as string;
    for (const input of [
      { id, status: "closed" },
      { id: "nope", status: "open" },
      { id, status: "open", expected_text: "sneaky" },
      { id, status: "open", rating: "bad" },
      { status: "open" },
      null,
    ]) {
      expect(await f.setFeedbackStatusCore(TOKEN, input)).toMatchObject({
        ok: false,
        error: "invalid",
      });
    }
  });
});

// ---------------------------------------------------------------------------
// When the database misbehaves, and what is never done
// ---------------------------------------------------------------------------

describe("failures", () => {
  test("a database that refuses a write is `failed`, with none of its words in the answer", async () => {
    h.store = fakeAgentDb(h.store.tables, {
      answer: (_table, kind): Answer | undefined =>
        kind === "upsert"
          ? { data: null, error: { code: "XX000", message: "secret column" } }
          : undefined,
    });
    const reply = await f.rateAgentMessageCore(TOKEN, good());
    expect(reply).toEqual({ ok: false, error: "failed" });
    expect(JSON.stringify(reply)).not.toContain("secret");
  });

  test("a database that never answers is a `timeout`", async () => {
    h.store = fakeAgentDb(h.store.tables, {
      answer: (_table, kind) =>
        kind === "upsert" ? new Promise<Answer>(() => {}) : undefined,
    });
    expect(
      await f.rateAgentMessageCore(TOKEN, good(), { deadlineMs: 40 }),
    ).toEqual({ ok: false, error: "timeout" });
  });

  test("a row of the table that is not what it should be fails the list, never guesses", async () => {
    h.store.tables.whatsapp_agent_feedback = [
      {
        id: "7a7a7a7a-7a7a-47a7-87a7-7a7a7a7a7a7a",
        session_id: SESSION,
        message_index: 1,
        rating: "meh",
        expected_text: null,
        reason: null,
        note: null,
        prompt_version: 1,
        source: "playground",
        status: "open",
        created_by: ADMIN,
        created_at: "2026-12-07T11:00:00.000Z",
        context: { transcript: [], persona: null, prompt_hash: HASH },
      },
    ];
    expect(await f.listFeedbackCore(TOKEN, { rating: "all" })).toEqual({
      ok: false,
      error: "failed",
    });
  });

  test("nothing is ever deleted", async () => {
    await f.rateAgentMessageCore(TOKEN, bad());
    await f.rateAgentMessageCore(TOKEN, good());
    await f.setFeedbackStatusCore(TOKEN, {
      id: feedback()[0]!.id as string,
      status: "dismissed",
    });
    const verbs = h.store.log.flatMap((query) =>
      query.chain.map((step) => step.name),
    );
    expect(verbs).not.toContain("delete");
  });
});
