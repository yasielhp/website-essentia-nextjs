import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { createRateLimiter } from "@/lib/campaigns/rate-limit";
import { agentHarness, promptRow, TOKEN } from "./agent-harness";
import { listInput, DEFAULT_FILTERS } from "./corrections-state";
import {
  editorReducer,
  INITIAL_EDITOR,
  publishInput,
  restoreInput,
  saveInput,
  type EditorState,
} from "./editor-state";
import {
  chatReducer,
  INITIAL_CHAT,
  runSend,
  type ChatAction,
  type ChatDeps,
} from "./playground-state";
import { badInput, goodInput, rateOutcome } from "./rating-state";
import {
  planOf,
  rerunReducer,
  runRerun,
  IDLE_RUN,
  type RerunAction,
  type RerunRun,
} from "./rerun";
import { parseSuggestResponse, parseTurnResponse } from "./route-client";
import type {
  AgentModel,
  ModelRequest,
  ModelResult,
  TokenUsage,
} from "./types";

/**
 * The screens' pure modules against the REAL cores: what the screen sends is
 * accepted by the server, and what the server sends is read by the screen.
 * The session check, the database and the MODEL are replaced (the model is a
 * script and `fetch` a trap): nothing here can reach a network. This is the
 * test that fails the day the two sides stop agreeing.
 */

const h = agentHarness();
const realFetch = globalThis.fetch;
let savedKey: string | undefined;
let prompts: typeof import("./prompts");
let playground: typeof import("./playground");
let feedback: typeof import("./feedback");
let suggest: typeof import("./suggest");

beforeAll(async () => {
  globalThis.fetch = (() => {
    throw new Error("the network is forbidden in these tests");
  }) as unknown as typeof fetch;
  savedKey = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  await h.install();
  prompts = await import("./prompts");
  playground = await import("./playground");
  feedback = await import("./feedback");
  suggest = await import("./suggest");
});
afterAll(() => {
  h.uninstall();
  globalThis.fetch = realFetch;
  if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = savedKey;
});

const MODEL_ID = "claude-opus-5-5";
const usageOf = (): TokenUsage => ({
  inputTokens: 1000,
  cacheReadTokens: 4000,
  cacheWriteTokens: 0,
  outputTokens: 100,
});
const reply = (text: string): ModelResult => ({
  ok: true,
  response: {
    content: [{ type: "text", text }],
    stopReason: "end_turn",
    stopCategory: null,
    model: MODEL_ID,
    attempts: [{ model: MODEL_ID, usage: usageOf() }],
    fellBack: false,
  },
});
function scripted(
  text: (request: ModelRequest) => string = () => "Hola, soy el asistente.",
): AgentModel {
  return {
    id: MODEL_ID,
    async complete(request) {
      return reply(text(request));
    },
  };
}
function ticking() {
  let at = Date.parse("2026-12-07T10:00:00.000Z");
  return () => new Date((at += 1000));
}
const limits = () => ({
  turnLimiter: createRateLimiter({ max: 1000, windowMs: 60_000 }),
  sessionLimiter: createRateLimiter({ max: 1000, windowMs: 60_000 }),
});

function tables() {
  return {
    whatsapp_agent_prompts: [
      promptRow({ version: 1, status: "published", body: "Texto vivo" }),
      promptRow({
        version: 2,
        status: "draft",
        body: "Texto del borrador",
        note: "Mi nota",
        updated_at: "2026-12-07T08:00:00.123Z",
      }),
    ],
    contacts: [],
  };
}
beforeEach(() => h.reset(tables()));

// ---------------------------------------------------------------------------
// The editor
// ---------------------------------------------------------------------------

async function editorLoaded(): Promise<EditorState> {
  const read = await prompts.readPromptsCore(TOKEN);
  if (!read.ok) throw new Error("could not read");
  return editorReducer(INITIAL_EDITOR, { type: "loaded", view: read.view });
}

describe("the editor and the prompt's cores", () => {
  test("a save, a publish and a restore built by the screen are accepted, and each answer is adopted", async () => {
    let state = await editorLoaded();
    state = editorReducer(state, {
      type: "edit",
      text: "Texto nuevo\r\ncon dos líneas",
      note: " Una nota ",
    });

    const saved = await prompts.savePromptDraftCore(TOKEN, saveInput(state));
    expect(saved.ok).toBe(true);
    state = editorReducer(state, {
      type: "settled",
      write: "save",
      reply: saved,
    });
    expect(state.notice).toEqual({ tone: "success", key: "saved" });
    expect(state.text).toBe("Texto nuevo\ncon dos líneas");
    expect(state.note).toBe("Una nota");

    const published = await prompts.publishPromptCore(
      TOKEN,
      publishInput(state),
    );
    expect(published.ok).toBe(true);
    state = editorReducer(state, {
      type: "settled",
      write: "publish",
      reply: published,
    });
    expect(state.view?.published?.body).toBe("Texto nuevo\ncon dos líneas");

    // Version 1 comes back as a new draft.
    const restored = await prompts.restorePromptCore(
      TOKEN,
      restoreInput(state, 1),
    );
    expect(restored.ok).toBe(true);
    state = editorReducer(state, {
      type: "settled",
      write: "restore",
      reply: restored,
    });
    expect(state.text).toBe("Texto vivo");
    expect(state.notice?.key).toBe("restored");
  });

  test("a save with no note at all is accepted: the box is blank on a live prompt and on a draft whose note was cleared", async () => {
    // Only a live prompt: the editor opens on its text with a blank note.
    h.reset({
      whatsapp_agent_prompts: [
        promptRow({ version: 1, status: "published", body: "Texto vivo" }),
      ],
      contacts: [],
    });
    let state = await editorLoaded();
    state = editorReducer(state, { type: "edit", text: "Texto vivo, mejor" });
    expect(saveInput(state).note).toBeNull();
    const saved = await prompts.savePromptDraftCore(TOKEN, saveInput(state));
    expect(saved).toMatchObject({ ok: true });
    state = editorReducer(state, {
      type: "settled",
      write: "save",
      reply: saved,
    });
    expect(state.notice).toEqual({ tone: "success", key: "saved" });

    // A draft that has a note, whose note is then cleared in the box.
    h.reset(tables());
    state = await editorLoaded();
    state = editorReducer(state, { type: "edit", note: "" });
    const cleared = await prompts.savePromptDraftCore(TOKEN, saveInput(state));
    expect(cleared).toMatchObject({ ok: true });
    state = editorReducer(state, {
      type: "settled",
      write: "save",
      reply: cleared,
    });
    expect(state.note).toBe("");
    expect(state.view?.draft?.note).toBeNull();
  });

  test("a second tab's save makes this one stale, and the text is kept", async () => {
    const mine = await editorLoaded();
    const theirs = await editorLoaded();
    const first = await prompts.savePromptDraftCore(
      TOKEN,
      saveInput(
        editorReducer(theirs, { type: "edit", text: "De la otra pestaña" }),
      ),
    );
    expect(first.ok).toBe(true);
    let state = editorReducer(mine, { type: "edit", text: "De esta pestaña" });
    const second = await prompts.savePromptDraftCore(TOKEN, saveInput(state));
    state = editorReducer(state, {
      type: "settled",
      write: "save",
      reply: second,
    });
    expect(state).toMatchObject({
      stale: true,
      text: "De esta pestaña",
      notice: { key: "stale" },
    });
  });

  test("the unsaved seed is saved as it is, and then it can be published", async () => {
    h.reset({ whatsapp_agent_prompts: [], contacts: [] });
    let state = await editorLoaded();
    const saved = await prompts.savePromptDraftCore(TOKEN, saveInput(state));
    expect(saved.ok).toBe(true);
    state = editorReducer(state, {
      type: "settled",
      write: "save",
      reply: saved,
    });
    const published = await prompts.publishPromptCore(
      TOKEN,
      publishInput(state),
    );
    expect(published.ok).toBe(true);
  });

  test("what the screen judges bad, the server judges bad: the same limits", async () => {
    const state = await editorLoaded();
    for (const text of ["", "   ", "x".repeat(20_001), "a\u0000b"]) {
      const refused = await prompts.savePromptDraftCore(
        TOKEN,
        saveInput(editorReducer(state, { type: "edit", text })),
      );
      expect(refused.ok).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// The chat
// ---------------------------------------------------------------------------

function chatDeps(model: AgentModel): ChatDeps {
  const deps = { model, now: ticking(), env: {}, ...limits() };
  return {
    start: (input) => playground.startSessionCore(TOKEN, input, deps),
    turn: async (input) =>
      JSON.stringify(await playground.runTurnCore(TOKEN, input, deps)),
    read: (id) => playground.getSessionCore(TOKEN, id, deps),
    now: ticking(),
  };
}

async function chat(model: AgentModel, texts: string[]) {
  let state = INITIAL_CHAT;
  const actions: ChatAction[] = [];
  const deps = chatDeps(model);
  for (const text of texts) {
    await runSend(deps, state, text, (action) => {
      actions.push(action);
      state = chatReducer(state, action);
    });
  }
  return { state, actions };
}

describe("the chat and the playground's cores", () => {
  test("a real turn is read by the screen, and the lines carry the server's indexes", async () => {
    const out = await chat(scripted(), ["Hola", "¿Y el horario?"]);
    expect(out.state.failure).toBeNull();
    expect(out.state.lines.map((l) => [l.index, l.role])).toEqual([
      [0, "client"],
      [1, "agent"],
      [2, "client"],
      [3, "agent"],
    ]);
    expect(out.state.session).toMatchObject({ turns: 2, turnsLeft: 28 });
    const stored = h.store.tables.whatsapp_agent_playground_sessions![0]!;
    expect(stored.turns).toBe(2);
    expect(out.state.session!.costCents).toBeCloseTo(
      stored.cost_cents as number,
      8,
    );
  });

  test("a real refusal is read as its word", async () => {
    const real = JSON.stringify(
      await playground.runTurnCore(
        TOKEN,
        { sessionId: "nope", text: "x" },
        { model: scripted(), now: ticking(), env: {}, ...limits() },
      ),
    );
    expect(parseTurnResponse(real)).toMatchObject({
      kind: "failed",
      error: "invalid",
    });
    const noKey = JSON.stringify(
      await playground.runTurnCore(
        TOKEN,
        { sessionId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", text: "x" },
        { now: ticking(), env: {}, ...limits() },
      ),
    );
    expect(parseTurnResponse(noKey)).toMatchObject({
      kind: "failed",
      error: "not_configured",
    });
  });

  test("a draft edited between two messages is `prompt_changed`, and nothing is spent", async () => {
    let state = INITIAL_CHAT;
    const deps = chatDeps(scripted());
    const dispatch = (action: ChatAction) =>
      (state = chatReducer(state, action));
    await runSend(deps, state, "Hola", dispatch);
    const before =
      h.store.tables.whatsapp_agent_playground_sessions![0]!.cost_cents;
    h.store.tables.whatsapp_agent_prompts![1]!.body = "Otro texto del borrador";
    await runSend(deps, state, "¿Hay hueco?", dispatch);
    expect(state.failure?.key).toBe("prompt_changed");
    expect(
      h.store.tables.whatsapp_agent_playground_sessions![0]!.cost_cents,
    ).toBe(before);
  });

  test("a rating built from the lines the screen holds is accepted, replaced when changed, and read back", async () => {
    const out = await chat(scripted(), ["Hola"]);
    const sessionId = out.state.session!.id;
    const agentLine = out.state.lines.find((l) => l.role === "agent")!;

    const good = rateOutcome(
      await feedback.rateAgentMessageCore(
        TOKEN,
        goodInput(sessionId, agentLine.index),
      ),
    );
    expect(good).toMatchObject({ kind: "saved", rating: { rating: "good" } });

    const bad = rateOutcome(
      await feedback.rateAgentMessageCore(
        TOKEN,
        badInput(
          sessionId,
          agentLine.index,
          "  Debía decir X.  ",
          "tone",
          "una nota",
        ),
      ),
    );
    expect(bad).toEqual({
      kind: "saved",
      rating: {
        rating: "bad",
        expectedText: "Debía decir X.",
        reason: "tone",
        note: "una nota",
      },
    });
    expect(h.store.tables.whatsapp_agent_feedback).toHaveLength(1);
  });

  test("what the window refuses, the server refuses, with the same word", async () => {
    const out = await chat(scripted(), ["Hola"]);
    const sessionId = out.state.session!.id;
    const index = out.state.lines.find((l) => l.role === "agent")!.index;
    for (const [text, problem] of [
      ["   ", "empty"],
      ["x".repeat(2001), "too_long"],
      ["mal\u0000texto", "characters"],
    ] as const) {
      const outcome = rateOutcome(
        await feedback.rateAgentMessageCore(TOKEN, {
          sessionId,
          messageIndex: index,
          rating: "bad",
          expectedText: text,
        }),
      );
      expect(outcome).toEqual({ kind: "problem", problem });
    }
    // The client's own line is not rateable.
    const clientIndex = out.state.lines.find((l) => l.role === "client")!.index;
    expect(
      rateOutcome(
        await feedback.rateAgentMessageCore(
          TOKEN,
          goodInput(sessionId, clientIndex),
        ),
      ),
    ).toEqual({ kind: "problem", problem: "not_rateable" });
  });
});

// ---------------------------------------------------------------------------
// The corrections
// ---------------------------------------------------------------------------

async function rated(model: AgentModel, texts: string[], expected: string) {
  const out = await chat(model, texts);
  const sessionId = out.state.session!.id;
  const index = out.state.lines.filter((l) => l.role === "agent").at(-1)!.index;
  const outcome = rateOutcome(
    await feedback.rateAgentMessageCore(
      TOKEN,
      badInput(sessionId, index, expected, ""),
    ),
  );
  if (outcome.kind !== "saved") throw new Error("could not rate");
  return h.store.tables.whatsapp_agent_feedback!.at(-1)!.id as string;
}

describe("the corrections and the repetition", () => {
  test("the list the screen asks for is the one the server gives, and a rating becomes a plan", async () => {
    const id = await rated(
      scripted(),
      ["Hola", "¿Cuánto cuesta?"],
      "Debía decir X.",
    );
    const listed = await feedback.listFeedbackCore(
      TOKEN,
      listInput(DEFAULT_FILTERS),
    );
    expect(listed).toMatchObject({ ok: true, items: [{ id }] });

    const detail = await feedback.getFeedbackCore(TOKEN, id);
    if (!detail.ok) throw new Error("could not read");
    const built = planOf(detail.feedback);
    expect(built).toMatchObject({
      ok: true,
      plan: {
        feedbackId: id,
        clientTurns: ["Hola", "¿Cuánto cuesta?"],
        persona: { kind: "fictional" },
        expectedText: "Debía decir X.",
      },
    });
    if (built.ok) {
      expect(built.plan.previousCostCents).toBeGreaterThan(0);
      expect(built.plan.previousAnswer).toBe("Hola, soy el asistente.");
    }
  });

  test("a saved conversation is run again on the draft through the real turn, in conversations of its own", async () => {
    const id = await rated(
      scripted(),
      ["Hola", "¿Cuánto cuesta?"],
      "Debía decir X.",
    );
    const detail = await feedback.getFeedbackCore(TOKEN, id);
    if (!detail.ok) throw new Error("could not read");
    const built = planOf(detail.feedback);
    if (!built.ok) throw new Error("no plan");

    const model = scripted(
      (request) =>
        `nueva respuesta a: ${request.messages.at(-1)?.content as string}`,
    );
    const deps = { model, now: ticking(), env: {}, ...limits() };
    let state: RerunRun = IDLE_RUN;
    await runRerun(
      {
        start: (input) =>
          playground.startSessionCore(
            TOKEN,
            {
              persona: input.persona,
              source: input.source,
            },
            deps,
          ),
        turn: async (input) =>
          JSON.stringify(await playground.runTurnCore(TOKEN, input, deps)),
        sleep: async () => {},
        stopped: () => false,
      },
      [built.plan],
      (action: RerunAction) => (state = rerunReducer(state, action)),
    );
    expect(state.phase).toBe("finished");
    expect(state.items[0]).toMatchObject({
      status: "done",
      newAnswer: "nueva respuesta a: ¿Cuánto cuesta?",
      turnsDone: 2,
    });
    // Two conversations now: the one that was rated, and the repetition, on the draft.
    const sessions = h.store.tables.whatsapp_agent_playground_sessions!;
    expect(sessions).toHaveLength(2);
    expect(sessions[1]).toMatchObject({ prompt_source: "draft", turns: 2 });
    expect(state.items[0]!.costCents).toBeCloseTo(
      sessions[1]!.cost_cents as number,
      8,
    );
    // The correction itself was not touched.
    expect(h.store.tables.whatsapp_agent_feedback![0]!.status).toBe("open");
  });

  test("a draft edited IN PLACE between two conversations stops the run: the second is not run on another text", async () => {
    const id = await rated(scripted(), ["Hola"], "Debía decir X.");
    const detail = await feedback.getFeedbackCore(TOKEN, id);
    if (!detail.ok) throw new Error("could not read");
    const built = planOf(detail.feedback);
    if (!built.ok) throw new Error("no plan");

    const deps = { model: scripted(), now: ticking(), env: {}, ...limits() };
    const sessionsBefore =
      h.store.tables.whatsapp_agent_playground_sessions!.length;
    let edited = false;
    let state: RerunRun = IDLE_RUN;
    await runRerun(
      {
        start: (input) =>
          playground.startSessionCore(
            TOKEN,
            { persona: input.persona, source: input.source },
            deps,
          ),
        turn: async (input) => {
          const reply = JSON.stringify(
            await playground.runTurnCore(TOKEN, input, deps),
          );
          if (!edited) {
            // Somebody saves the draft (same version number, new text) after
            // the first conversation has been answered.
            edited = true;
            const read = await prompts.readPromptsCore(TOKEN);
            if (!read.ok) throw new Error("could not read");
            const saved = await prompts.savePromptDraftCore(TOKEN, {
              body: "Otro texto del borrador",
              note: null,
              expected: read.view.expected,
            });
            if (!saved.ok) throw new Error("could not edit");
          }
          return reply;
        },
        sleep: async () => {},
        stopped: () => false,
      },
      [built.plan, { ...built.plan, feedbackId: "second" }],
      (action: RerunAction) => (state = rerunReducer(state, action)),
    );

    expect(state.items.map((item) => item.status)).toEqual(["done", "failed"]);
    expect(state.items[1]).toMatchObject({ error: "prompt_changed" });
    expect(state.stoppedBy).toBe("prompt_changed");
    // The second conversation was opened and left empty: nothing was asked of
    // the model on the new text.
    const sessions =
      h.store.tables.whatsapp_agent_playground_sessions!.slice(sessionsBefore);
    expect(sessions.map((session) => session.turns)).toEqual([1, 0]);
  });

  test("a real suggestion is read by the screen, and so is a real refusal", async () => {
    const id = await rated(scripted(), ["Hola"], "Debía decir X.");
    const read = await prompts.readPromptsCore(TOKEN);
    if (!read.ok) throw new Error("could not read");
    const model = scripted(
      () => "<resumen>\nCambio.\n</resumen>\n<prompt>\nTexto nuevo.\n</prompt>",
    );
    const real = await suggest.suggestChangeCore(
      TOKEN,
      { feedbackIds: [id], expected: read.view.expected },
      {
        model,
        now: ticking(),
        env: {},
        limiter: createRateLimiter({ max: 100, windowMs: 60_000 }),
      },
    );
    const parsed = parseSuggestResponse(JSON.stringify(real));
    expect(parsed).toMatchObject({
      kind: "ok",
      summary: "Cambio.",
      previousBody: "Texto del borrador",
      corrections: 1,
    });
    if (parsed.kind === "ok") {
      expect(parsed.view.draft?.body).toBe("Texto nuevo.");
      // The screen adopts it as the editor's view (the box was not touched, so
      // it takes the new text), and the next write is conditioned on it.
      const before = editorReducer(INITIAL_EDITOR, {
        type: "loaded",
        view: read.view,
      });
      const state = editorReducer(before, {
        type: "refreshed",
        view: parsed.view,
      });
      expect(state.text).toBe("Texto nuevo.");
      expect(state.notice).toBeNull();
      expect(saveInput(state).expected).toEqual(parsed.view.expected);

      // Typed in while the model worked: the text stays, unsaved, and the
      // next write is conditioned on the NEW view all the same.
      const typed = editorReducer(before, {
        type: "edit",
        text: "Lo que escribía yo",
      });
      const kept = editorReducer(typed, {
        type: "refreshed",
        view: parsed.view,
      });
      expect(kept.text).toBe("Lo que escribía yo");
      expect(kept.notice?.key).toBe("refreshedKept");
      expect(saveInput(kept).expected).toEqual(parsed.view.expected);
    }
    // The same call again, on the view that was read before: stale.
    const stale = await suggest.suggestChangeCore(
      TOKEN,
      { feedbackIds: [id], expected: read.view.expected },
      {
        model,
        now: ticking(),
        env: {},
        limiter: createRateLimiter({ max: 100, windowMs: 60_000 }),
      },
    );
    expect(parseSuggestResponse(JSON.stringify(stale))).toMatchObject({
      kind: "failed",
      error: "stale",
    });
  });
});
