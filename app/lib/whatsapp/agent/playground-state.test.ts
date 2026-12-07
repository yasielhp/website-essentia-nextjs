import { describe, expect, test } from "bun:test";
import {
  CHAT_TEXT_MAX,
  CHAT_TURN_LIMIT,
  chatReducer,
  checkChatText,
  dailyCapReached,
  INITIAL_CHAT,
  needsNewConversation,
  personaInput,
  runSend,
  sendBlock,
  turnLimitReached,
  type ChatAction,
  type ChatDeps,
  type ChatSession,
  type ChatState,
} from "./playground-state";
import { MAX_PLAYGROUND_TEXT, MAX_PLAYGROUND_TURNS } from "./playground";
import type { SessionReply } from "./playground";
import type { TranscriptEntry, TurnTrace } from "./types";

const AT = "2026-12-07T10:00:00.000Z";
const trace = (cost = 1.5): TurnTrace =>
  ({
    model: "m",
    toolCalls: [],
    costCents: cost,
    iterations: [],
  }) as unknown as TurnTrace;

const usage = (over: Record<string, number> = {}) => ({
  inputTokens: 1,
  cacheReadTokens: 2,
  cacheWriteTokens: 3,
  outputTokens: 4,
  costCents: 1.5,
  sessionCostCents: 1.5,
  turns: 1,
  turnsLeft: 29,
  dailyCostCents: 11.5,
  dailyCapCents: 500,
  ...over,
});

const okBody = (text = "Hola, soy el asistente.", over = {}) =>
  JSON.stringify({
    ok: true,
    message: { index: 1, text, at: AT },
    clientIndex: 0,
    trace: trace(),
    usage: usage(),
    ...over,
  });

const session = (over: Partial<ChatSession> = {}): ChatSession => ({
  id: "sess-1",
  promptVersion: 2,
  promptSource: "draft",
  turns: 0,
  turnsLeft: 30,
  costCents: 0,
  ...over,
});

const sessionReply = (over: Record<string, unknown> = {}): SessionReply =>
  ({
    ok: true,
    session: {
      id: "sess-1",
      persona: { kind: "fictional", locale: null },
      promptSource: "draft",
      promptVersion: 2,
      promptHash: "0123456789abcdef",
      turns: 0,
      turnsLeft: 30,
      costCents: 0,
      createdAt: AT,
      updatedAt: AT,
      transcript: [],
      ...over,
    },
  }) as SessionReply;

type Fake = ChatDeps & {
  started: unknown[];
  turned: { sessionId: string; text: string }[];
  reads: string[];
};

function fake(over: Partial<ChatDeps> = {}): Fake {
  const out: Fake = {
    started: [],
    turned: [],
    reads: [],
    async start(input) {
      out.started.push(input);
      return sessionReply();
    },
    async turn(input) {
      out.turned.push(input);
      return okBody();
    },
    async read(id) {
      out.reads.push(id);
      return sessionReply();
    },
    now: () => new Date(AT),
    ...over,
  };
  return out;
}

/** Runs a send and the reducer it dispatches into, as the screen does. */
async function send(
  deps: ChatDeps,
  from: ChatState = INITIAL_CHAT,
  text = "Hola",
) {
  let state = from;
  const actions: ChatAction[] = [];
  await runSend(deps, state, text, (action) => {
    actions.push(action);
    state = chatReducer(state, action);
  });
  return { state, actions, types: actions.map((a) => a.type) };
}

describe("what may be sent", () => {
  test("the limits are the server's", () => {
    expect(CHAT_TEXT_MAX).toBe(MAX_PLAYGROUND_TEXT);
    expect(CHAT_TURN_LIMIT).toBe(MAX_PLAYGROUND_TURNS);
  });

  test("the text is trimmed and must be plain text of 1 to 4096 characters", () => {
    expect(checkChatText("  Hola  ")).toEqual({ ok: true, text: "Hola" });
    expect(checkChatText("   ")).toEqual({ ok: false });
    expect(checkChatText("a".repeat(CHAT_TEXT_MAX)).ok).toBe(true);
    expect(checkChatText("a".repeat(CHAT_TEXT_MAX + 1)).ok).toBe(false);
    expect(checkChatText("a\u0000b").ok).toBe(false);
  });

  test("the pretend client as the server takes it", () => {
    expect(personaInput({ kind: "fictional", locale: null })).toEqual({
      kind: "fictional",
    });
    expect(personaInput({ kind: "fictional", locale: "en" })).toEqual({
      kind: "fictional",
      locale: "en",
    });
    expect(
      personaInput({ kind: "contact", contactId: "c", label: "Lucía" }),
    ).toEqual({
      kind: "contact",
      contactId: "c",
    });
  });

  test("each thing that stops a message is named, in order", () => {
    const text = "Hola";
    expect(sendBlock(INITIAL_CHAT, text, true)).toBeNull();
    expect(sendBlock(INITIAL_CHAT, text, false)).toBe("not_configured");
    expect(sendBlock({ ...INITIAL_CHAT, pending: "x" }, text, true)).toBe(
      "pending",
    );
    expect(sendBlock(INITIAL_CHAT, "  ", true)).toBe("empty");
    expect(
      sendBlock(
        { ...INITIAL_CHAT, session: session({ turnsLeft: 0 }) },
        text,
        true,
      ),
    ).toBe("turn_limit");
    expect(
      sendBlock(
        { ...INITIAL_CHAT, budget: { spentCents: 500, capCents: 500 } },
        text,
        true,
      ),
    ).toBe("daily_cap");
    expect(dailyCapReached({ spentCents: 499, capCents: 500 })).toBe(false);
    expect(dailyCapReached(null)).toBe(false);
    expect(turnLimitReached(INITIAL_CHAT)).toBe(false);
  });
});

describe("the conversation", () => {
  test("changing who the client is, or which prompt answers, empties it", () => {
    let state: ChatState = {
      ...INITIAL_CHAT,
      session: session(),
      lines: [{ index: 0, role: "client", text: "x", at: AT }],
      ratings: {
        1: { rating: "good", expectedText: null, reason: null, note: null },
      },
    };
    const persona = chatReducer(state, {
      type: "persona",
      persona: { kind: "fictional", locale: "en" },
    });
    expect(persona).toMatchObject({
      session: null,
      lines: [],
      ratings: {},
      persona: { locale: "en" },
    });
    state = chatReducer(state, { type: "source", source: "published" });
    expect(state).toMatchObject({
      source: "published",
      session: null,
      lines: [],
    });
    expect(
      chatReducer(
        { ...state, lines: [{ index: 0, role: "client", text: "x", at: AT }] },
        { type: "reset" },
      ).lines,
    ).toEqual([]);
    // The budget survives: it is the day's, not the conversation's.
    expect(
      chatReducer(
        { ...INITIAL_CHAT, budget: { spentCents: 1, capCents: 5 } },
        { type: "reset" },
      ).budget,
    ).toEqual({ spentCents: 1, capCents: 5 });
  });

  test("a rating is kept by the index the server gave the line", () => {
    const rating = {
      rating: "bad" as const,
      expectedText: "X",
      reason: null,
      note: null,
    };
    expect(
      chatReducer(INITIAL_CHAT, { type: "rating", index: 7, rating })
        .ratings[7],
    ).toEqual(rating);
  });
});

describe("sending a message", () => {
  test("with no conversation yet it starts one, on the persona and prompt chosen, then runs the turn", async () => {
    const deps = fake();
    const out = await send(deps, {
      ...INITIAL_CHAT,
      persona: { kind: "fictional", locale: "es" },
      source: "published",
    });
    expect(out.types).toEqual(["sending", "sessionStarted", "turnOk"]);
    expect(deps.started).toEqual([
      { persona: { kind: "fictional", locale: "es" }, source: "published" },
    ]);
    expect(deps.turned).toEqual([{ sessionId: "sess-1", text: "Hola" }]);
    expect(out.state.pending).toBeNull();
    expect(out.state.lines.map((l) => [l.index, l.role, l.text])).toEqual([
      [0, "client", "Hola"],
      [1, "agent", "Hola, soy el asistente."],
    ]);
    expect(out.state.session).toMatchObject({
      id: "sess-1",
      turns: 1,
      turnsLeft: 29,
      costCents: 1.5,
    });
    expect(out.state.budget).toEqual({ spentCents: 11.5, capCents: 500 });
  });

  test("the lines carry the server's indexes, never counted here", async () => {
    const deps = fake({
      async turn() {
        return okBody("Respuesta", {
          message: { index: 5, text: "Respuesta", at: AT },
          clientIndex: 4,
        });
      },
    });
    const out = await send(deps, { ...INITIAL_CHAT, session: session() });
    expect(out.state.lines.map((l) => l.index)).toEqual([4, 5]);
  });

  test("with a conversation going it does not start another", async () => {
    const deps = fake();
    const out = await send(deps, {
      ...INITIAL_CHAT,
      session: session({ turns: 3 }),
    });
    expect(deps.started).toEqual([]);
    expect(out.types).toEqual(["sending", "turnOk"]);
  });

  test("text that is not a message dispatches nothing and calls nothing", async () => {
    const deps = fake();
    const out = await send(deps, INITIAL_CHAT, "   ");
    expect(out.actions).toEqual([]);
    expect(deps.started).toEqual([]);
    expect(deps.turned).toEqual([]);
  });

  test("a conversation that could not be started says why and runs no turn", async () => {
    const deps = fake({
      async start() {
        return { ok: false, error: "no_prompt" };
      },
    });
    const out = await send(deps);
    expect(out.types).toEqual(["sending", "turnFailed"]);
    expect(out.state.failure).toMatchObject({ key: "no_prompt" });
    expect(out.state.pending).toBeNull();
    expect(deps.turned).toEqual([]);
    // A word the screen has none for is `failed`.
    const odd = fake({
      async start() {
        return { ok: false, error: "weird" as never };
      },
    });
    expect((await send(odd)).state.failure?.key).toBe("failed");
  });

  test.each([
    ["daily_cap", { costCents: 0 }],
    ["rate_limited", {}],
    ["not_configured", {}],
    ["turn_limit", {}],
    ["busy", {}],
  ])(
    "a turn that is refused (%s) says so, keeps the line unsent, and does not read the conversation again",
    async (error, extra) => {
      const deps = fake({
        async turn() {
          return JSON.stringify({ ok: false, error, ...extra });
        },
      });
      const out = await send(deps, { ...INITIAL_CHAT, session: session() });
      expect(out.state.failure).toMatchObject({ key: error });
      expect(out.state.lines).toEqual([]);
      expect(deps.reads).toEqual([]);
    },
  );

  test("a turn that reached the model and failed shows what it did and cost, and moves the day's spending", async () => {
    const deps = fake({
      async turn() {
        return JSON.stringify({
          ok: false,
          error: "refused",
          trace: trace(2),
          partialText: "no puedo",
          usage: { costCents: 2, dailyCostCents: 30, dailyCapCents: 500 },
        });
      },
    });
    const out = await send(deps, {
      ...INITIAL_CHAT,
      session: session(),
      budget: { spentCents: 28, capCents: 500 },
    });
    expect(out.state.failure).toMatchObject({
      key: "refused",
      partialText: "no puedo",
      costCents: 2,
    });
    expect(out.state.failure?.trace).not.toBeNull();
    expect(out.state.budget).toEqual({ spentCents: 30, capCents: 500 });
    expect(deps.reads).toEqual([]);
  });

  test.each([
    ["the platform's page", async () => "<html>504</html>"],
    ["a dropped connection", async () => null],
    [
      "a call that threw",
      async () => {
        throw new Error("offline");
      },
    ],
    ["the server's own timeout", async () => '{"ok":false,"error":"timeout"}'],
    ["a failure of the server", async () => '{"ok":false,"error":"failed"}'],
    [
      "a conversation written meanwhile",
      async () => '{"ok":false,"error":"stale"}',
    ],
  ])(
    "%s: it is not guessed, the conversation is read again and THAT is shown",
    async (_name, turn) => {
      const server: TranscriptEntry[] = [
        { index: 0, role: "client", text: "Hola", at: AT },
        {
          index: 1,
          role: "agent",
          text: "Sí que llegó",
          at: AT,
          trace: trace(),
        },
      ];
      const deps = fake({
        turn,
        async read() {
          return sessionReply({
            turns: 1,
            turnsLeft: 29,
            costCents: 1.5,
            transcript: server,
          });
        },
      });
      const out = await send(deps, { ...INITIAL_CHAT, session: session() });
      expect(out.types.at(-1)).toBe("synced");
      expect(out.state.lines.map((l) => l.text)).toEqual([
        "Hola",
        "Sí que llegó",
      ]);
      expect(out.state.session).toMatchObject({
        turns: 1,
        turnsLeft: 29,
        costCents: 1.5,
      });
      expect(out.state.pending).toBeNull();
      // The failure is still said: the person knows something went wrong.
      expect(out.state.failure).not.toBeNull();
    },
  );

  test("if the conversation cannot be read again either, what is on screen stays and the failure is said", async () => {
    const deps = fake({
      async turn() {
        return null;
      },
      async read() {
        return { ok: false, error: "timeout" };
      },
    });
    const out = await send(deps, { ...INITIAL_CHAT, session: session() });
    expect(out.state.failure?.key).toBe("unknown");
    expect(out.types).not.toContain("synced");
    expect(out.state.pending).toBeNull();
  });

  test("a prompt that changed, no turns left and a contact that is gone need a new conversation, and nothing else does", async () => {
    for (const [error, needs] of [
      ["prompt_changed", true],
      ["turn_limit", true],
      ["contact_not_found", true],
      ["daily_cap", false],
      ["busy", false],
    ] as const) {
      const out = await send(
        fake({
          async turn() {
            return JSON.stringify({ ok: false, error });
          },
        }),
        { ...INITIAL_CHAT, session: session() },
      );
      expect(needsNewConversation(out.state.failure)).toBe(needs);
    }
    expect(needsNewConversation(null)).toBe(false);
  });

  test("the next message clears the last failure", async () => {
    const failed = await send(
      fake({
        async turn() {
          return '{"ok":false,"error":"busy"}';
        },
      }),
      { ...INITIAL_CHAT, session: session() },
    );
    expect(failed.state.failure).not.toBeNull();
    const again = await send(fake(), failed.state);
    expect(again.state.failure).toBeNull();
  });

  test("a start that throws is `failed`, never an exception", async () => {
    const out = await send(
      fake({
        async start() {
          throw new Error("boom");
        },
      }),
    );
    expect(out.state.failure?.key).toBe("failed");
    expect(out.state.pending).toBeNull();
  });
});
