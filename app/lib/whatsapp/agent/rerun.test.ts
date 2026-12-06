import { describe, expect, test } from "bun:test";
import {
  ESTIMATE_MARGIN,
  estimateRerun,
  exceedsBudget,
  IDLE_RUN,
  limitOf,
  MIN_TURN_CENTS,
  needsConfirmation,
  planOf,
  RATE_RETRIES,
  RATE_WAIT_MS,
  RERUN_CONFIRM_ABOVE_CENTS,
  RERUN_MAX_ITEMS,
  RERUN_MAX_TURNS,
  rerunReducer,
  runRerun,
  summaryOf,
  type RerunAction,
  type RerunDeps,
  type RerunPlan,
  type RerunRun,
} from "./rerun";
import type { SessionReply } from "./playground";
import type { TranscriptEntry, TurnTrace } from "./types";

const AT = "2026-12-07T10:00:00.000Z";
const CONTACT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const agent = (
  index: number,
  text: string,
  cost: number | null = 1.5,
): TranscriptEntry => ({
  index,
  role: "agent",
  text,
  at: AT,
  trace: (cost === null ? {} : { costCents: cost }) as unknown as TurnTrace,
});
const client = (index: number, text: string): TranscriptEntry => ({
  index,
  role: "client",
  text,
  at: AT,
});

type Detail = Parameters<typeof planOf>[0];
const detail = (
  over: Partial<Detail> = {},
  transcript?: TranscriptEntry[],
): Detail => ({
  id: "fb-1",
  rating: "bad",
  expectedText: "Debía decir X.",
  source: "playground",
  context: {
    transcript: transcript ?? [
      client(0, "¿Cuánto cuesta?"),
      agent(1, "80 euros."),
    ],
    persona: { kind: "fictional" } as never,
    prompt_hash: "h",
  },
  ...over,
});

describe("the plan of a saved conversation", () => {
  test("the pretend client's turns in order, the answer that was rated, what was asked for and what it cost", () => {
    const out = planOf(
      detail({}, [
        client(0, "Hola"),
        agent(1, "Buenas", 1),
        client(2, "¿Cuánto cuesta?"),
        agent(3, "80 euros.", 2),
      ]),
    );
    expect(out).toEqual({
      ok: true,
      plan: {
        feedbackId: "fb-1",
        rating: "bad",
        persona: { kind: "fictional" },
        clientTurns: ["Hola", "¿Cuánto cuesta?"],
        previousAnswer: "80 euros.",
        expectedText: "Debía decir X.",
        previousCostCents: 3,
      },
    });
  });

  test("a conversation held as an existing contact is replayed as her; a language is kept", () => {
    const as = (persona: unknown) =>
      planOf(
        detail({
          context: {
            transcript: [client(0, "x"), agent(1, "y")],
            persona,
            prompt_hash: "h",
          } as never,
        }),
      );
    expect(as({ kind: "contact", contact_id: CONTACT })).toMatchObject({
      ok: true,
      plan: { persona: { kind: "contact", contactId: CONTACT } },
    });
    expect(as({ kind: "fictional", locale: "en" })).toMatchObject({
      plan: { persona: { kind: "fictional", locale: "en" } },
    });
    // A persona the screen cannot read is a fictional client, never a guess.
    for (const odd of [
      null,
      { kind: "contact", contact_id: "no" },
      { kind: "x" },
    ]) {
      expect(as(odd)).toMatchObject({
        plan: { persona: { kind: "fictional" } },
      });
    }
  });

  test("a «Bien» can be repeated: it has no expected text", () => {
    expect(
      planOf(detail({ rating: "good", expectedText: null })),
    ).toMatchObject({
      ok: true,
      plan: { rating: "good", expectedText: null },
    });
  });

  test("what cannot be replayed says why", () => {
    expect(planOf(detail({ source: "real" }))).toEqual({
      ok: false,
      reason: "not_playground",
    });
    expect(planOf(detail({}, [agent(0, "Hola")]))).toEqual({
      ok: false,
      reason: "no_turns",
    });
    expect(planOf(detail({}, [client(0, "Hola")]))).toEqual({
      ok: false,
      reason: "shape",
    });
    expect(planOf(detail({}, []))).toEqual({ ok: false, reason: "shape" });
    expect(planOf(detail({ context: { transcript: null } as never }))).toEqual({
      ok: false,
      reason: "shape",
    });
  });

  test("a trace with no cost is counted as nothing (the estimate has a floor)", () => {
    const out = planOf(detail({}, [client(0, "x"), agent(1, "y", null)]));
    expect(out).toMatchObject({ plan: { previousCostCents: 0 } });
  });
});

const plan = (over: Partial<RerunPlan> = {}): RerunPlan => ({
  feedbackId: "fb",
  rating: "bad",
  persona: { kind: "fictional" },
  clientTurns: ["a"],
  previousAnswer: "prev",
  expectedText: "exp",
  previousCostCents: 2,
  ...over,
});

describe("what it will cost", () => {
  test("what the conversations cost when they were held, with a margin, never under a cent a turn", () => {
    expect(estimateRerun([plan({ previousCostCents: 2 })])).toEqual({
      turns: 1,
      conversations: 1,
      cents: 2 * ESTIMATE_MARGIN,
    });
    expect(
      estimateRerun([
        plan({ clientTurns: ["a", "b", "c"], previousCostCents: 0 }),
      ]).cents,
    ).toBe(3 * MIN_TURN_CENTS * ESTIMATE_MARGIN);
    expect(
      estimateRerun([plan(), plan({ previousCostCents: 5 })]),
    ).toMatchObject({
      turns: 2,
      conversations: 2,
      cents: 7 * ESTIMATE_MARGIN,
    });
    expect(estimateRerun([])).toEqual({ turns: 0, conversations: 0, cents: 0 });
  });

  test("above ten cents it has to be confirmed", () => {
    expect(RERUN_CONFIRM_ABOVE_CENTS).toBe(10);
    expect(needsConfirmation({ turns: 1, conversations: 1, cents: 10 })).toBe(
      false,
    );
    expect(
      needsConfirmation({ turns: 1, conversations: 1, cents: 10.01 }),
    ).toBe(true);
  });

  test("a run that may not fit in what is left of the day is said", () => {
    const estimate = { turns: 3, conversations: 1, cents: 20 };
    expect(exceedsBudget(estimate, { spentCents: 481, capCents: 500 })).toBe(
      true,
    );
    expect(exceedsBudget(estimate, { spentCents: 480, capCents: 500 })).toBe(
      false,
    );
    expect(exceedsBudget(estimate, null)).toBe(false);
  });

  test("how big a run may be", () => {
    expect(limitOf([plan()])).toBeNull();
    expect(
      limitOf(Array.from({ length: RERUN_MAX_ITEMS + 1 }, () => plan())),
    ).toBe("too_many_conversations");
    expect(
      limitOf(Array.from({ length: RERUN_MAX_ITEMS }, () => plan())),
    ).toBeNull();
    expect(
      limitOf([
        plan({
          clientTurns: Array.from({ length: RERUN_MAX_TURNS + 1 }, () => "x"),
        }),
      ]),
    ).toBe("too_many_turns");
  });
});

describe("the state of a run", () => {
  const begun = (plans: RerunPlan[]): RerunRun =>
    rerunReducer(IDLE_RUN, { type: "begin", plans });

  test("it begins with everything waiting", () => {
    const state = begun([plan(), plan({ feedbackId: "b" })]);
    expect(state.phase).toBe("running");
    expect(state.items.map((i) => i.status)).toEqual(["queued", "queued"]);
    expect(state.stoppedBy).toBeNull();
  });

  test("each conversation: running, a turn counted and paid, then its answer", () => {
    let state = begun([plan()]);
    state = rerunReducer(state, { type: "itemStart", index: 0 });
    state = rerunReducer(state, {
      type: "itemTurn",
      index: 0,
      costCents: 1.2,
      ok: true,
    });
    state = rerunReducer(state, {
      type: "itemDone",
      index: 0,
      answer: "nueva",
    });
    expect(state.items[0]).toMatchObject({
      status: "done",
      turnsDone: 1,
      costCents: 1.2,
      newAnswer: "nueva",
      error: null,
    });
  });

  test("a call that failed after it reached the model still costs, but does not count as a turn", () => {
    let state = begun([plan()]);
    state = rerunReducer(state, {
      type: "itemTurn",
      index: 0,
      costCents: 2,
      ok: false,
    });
    expect(state.items[0]).toMatchObject({ turnsDone: 0, costCents: 2 });
  });

  test("stopping skips what has not begun, and keeps the first reason", () => {
    let state = begun([plan(), plan(), plan()]);
    state = rerunReducer(state, { type: "itemStart", index: 0 });
    state = rerunReducer(state, {
      type: "itemFailed",
      index: 0,
      error: "daily_cap",
    });
    state = rerunReducer(state, { type: "stop", by: "daily_cap" });
    state = rerunReducer(state, { type: "stop", by: "user" });
    expect(state.items.map((i) => i.status)).toEqual([
      "failed",
      "skipped",
      "skipped",
    ]);
    expect(state.stoppedBy).toBe("daily_cap");
    expect(rerunReducer(state, { type: "finished" }).phase).toBe("finished");
  });

  test("only an answer that came can be marked, either way, and the mark can be taken back", () => {
    let state = begun([plan(), plan()]);
    state = rerunReducer(state, { type: "itemDone", index: 0, answer: "a" });
    state = rerunReducer(state, { type: "mark", index: 0, mark: "ok" });
    state = rerunReducer(state, { type: "mark", index: 1, mark: "ok" });
    expect(state.items.map((i) => i.mark)).toEqual(["ok", null]);
    state = rerunReducer(state, { type: "mark", index: 0, mark: "not_ok" });
    expect(state.items[0]!.mark).toBe("not_ok");
    state = rerunReducer(state, { type: "mark", index: 0, mark: null });
    expect(state.items[0]!.mark).toBeNull();
    expect(rerunReducer(state, { type: "clear" })).toEqual(IDLE_RUN);
  });

  test("the summary counts what was done, what failed, what was marked and what is left to mark", () => {
    let state = begun([plan(), plan(), plan(), plan()]);
    state = rerunReducer(state, { type: "itemDone", index: 0, answer: "a" });
    state = rerunReducer(state, { type: "itemDone", index: 1, answer: "b" });
    state = rerunReducer(state, {
      type: "itemFailed",
      index: 2,
      error: "busy",
    });
    state = rerunReducer(state, {
      type: "itemTurn",
      index: 0,
      costCents: 1,
      ok: true,
    });
    state = rerunReducer(state, {
      type: "itemTurn",
      index: 1,
      costCents: 2.5,
      ok: true,
    });
    state = rerunReducer(state, { type: "mark", index: 0, mark: "ok" });
    expect(summaryOf(state.items)).toEqual({
      total: 4,
      done: 2,
      failed: 1,
      skipped: 0,
      ok: 1,
      notOk: 0,
      unmarked: 1,
      costCents: 3.5,
    });
    state = rerunReducer(state, { type: "stop", by: "user" });
    expect(summaryOf(state.items).skipped).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Running it
// ---------------------------------------------------------------------------

const turnOk = (text: string, cost = 1.5) =>
  JSON.stringify({
    ok: true,
    message: { index: 1, text, at: AT },
    clientIndex: 0,
    trace: { toolCalls: [] },
    usage: {
      inputTokens: 1,
      cacheReadTokens: 1,
      cacheWriteTokens: 1,
      outputTokens: 1,
      costCents: cost,
      sessionCostCents: cost,
      turns: 1,
      turnsLeft: 29,
      dailyCostCents: 10,
      dailyCapCents: 500,
    },
  });
const turnFail = (error: string, usage?: object) =>
  JSON.stringify({ ok: false, error, ...(usage ? { usage } : {}) });

const started = (id: string): SessionReply =>
  ({ ok: true, session: { id, transcript: [] } }) as unknown as SessionReply;

function fakeDeps(
  over: Partial<RerunDeps> & {
    script?: (
      call: number,
      input: { sessionId: string; text: string },
    ) => string | null | Promise<string | null>;
  } = {},
) {
  const log = {
    started: [] as unknown[],
    turns: [] as { sessionId: string; text: string }[],
    slept: [] as number[],
  };
  let sessions = 0;
  let calls = 0;
  const deps: RerunDeps = {
    async start(input) {
      log.started.push(input);
      return started(`session-${++sessions}`);
    },
    async turn(input) {
      log.turns.push(input);
      return over.script
        ? over.script(++calls, input)
        : turnOk(`respuesta a ${input.text}`);
    },
    async sleep(ms) {
      log.slept.push(ms);
    },
    stopped: () => false,
    ...over,
  };
  return { deps, log };
}

async function run(deps: RerunDeps, plans: RerunPlan[]) {
  let state: RerunRun = IDLE_RUN;
  const actions: RerunAction[] = [];
  await runRerun(deps, plans, (action) => {
    actions.push(action);
    state = rerunReducer(state, action);
  });
  return { state, actions };
}

describe("running it", () => {
  test("each saved conversation in a conversation of its own, on the DRAFT, with its client's turns in order", async () => {
    const { deps, log } = fakeDeps();
    const out = await run(deps, [
      plan({ feedbackId: "a", clientTurns: ["uno", "dos"] }),
      plan({
        feedbackId: "b",
        clientTurns: ["tres"],
        persona: { kind: "contact", contactId: CONTACT },
      }),
    ]);
    expect(log.started).toEqual([
      { persona: { kind: "fictional" }, source: "draft" },
      { persona: { kind: "contact", contactId: CONTACT }, source: "draft" },
    ]);
    expect(log.turns).toEqual([
      { sessionId: "session-1", text: "uno" },
      { sessionId: "session-1", text: "dos" },
      { sessionId: "session-2", text: "tres" },
    ]);
    expect(out.state.phase).toBe("finished");
    // The answer kept is the one to the LAST message.
    expect(
      out.state.items.map((i) => [i.status, i.newAnswer, i.turnsDone]),
    ).toEqual([
      ["done", "respuesta a dos", 2],
      ["done", "respuesta a tres", 1],
    ]);
    expect(summaryOf(out.state.items).costCents).toBeCloseTo(4.5, 8);
  });

  test("a conversation that fails is marked and the next goes on", async () => {
    const { deps } = fakeDeps({
      script: (call) =>
        call === 1
          ? turnFail("refused", {
              costCents: 2,
              dailyCostCents: 12,
              dailyCapCents: 500,
            })
          : turnOk("bien"),
    });
    const out = await run(deps, [
      plan({ feedbackId: "a" }),
      plan({ feedbackId: "b" }),
    ]);
    expect(out.state.items.map((i) => [i.status, i.error])).toEqual([
      ["failed", "refused"],
      ["done", null],
    ]);
    // What the failed call cost is counted all the same.
    expect(out.state.items[0]!.costCents).toBe(2);
    expect(out.state.stoppedBy).toBeNull();
  });

  test.each([
    "daily_cap",
    "not_configured",
    "forbidden",
    "prompt_changed",
    "no_prompt",
  ])(
    "%s would be the same for every conversation: the run stops and the rest are skipped",
    async (error) => {
      const { deps, log } = fakeDeps({ script: () => turnFail(error) });
      const out = await run(deps, [plan(), plan(), plan()]);
      expect(out.state.items.map((i) => i.status)).toEqual([
        "failed",
        "skipped",
        "skipped",
      ]);
      expect(out.state.stoppedBy).toBe(error);
      expect(log.started).toHaveLength(1);
      expect(out.state.phase).toBe("finished");
    },
  );

  test("a conversation that cannot be started stops the run when the reason is the brake or the key, and goes on when it is only that contact", async () => {
    let n = 0;
    const gone = fakeDeps({
      async start() {
        return ++n === 1
          ? ({ ok: false, error: "contact_not_found" } as SessionReply)
          : started("s2");
      },
    });
    const a = await run(gone.deps, [plan(), plan()]);
    expect(a.state.items.map((i) => [i.status, i.error])).toEqual([
      ["failed", "contact_not_found"],
      ["done", null],
    ]);
    const braked = fakeDeps({
      async start() {
        return { ok: false, error: "rate_limited" };
      },
    });
    const b = await run(braked.deps, [plan(), plan()]);
    expect(b.state.items.map((i) => i.status)).toEqual(["failed", "skipped"]);
    expect(b.state.stoppedBy).toBe("rate_limited");
  });

  test("the brake of turns per minute is waited for, a few times, and then it stops the run", async () => {
    let calls = 0;
    const patient = fakeDeps({
      script: () =>
        ++calls <= 2 ? turnFail("rate_limited") : turnOk("al fin"),
    });
    const ok = await run(patient.deps, [plan()]);
    expect(ok.state.items[0]).toMatchObject({
      status: "done",
      newAnswer: "al fin",
    });
    expect(patient.log.slept).toEqual([RATE_WAIT_MS, RATE_WAIT_MS]);

    const never = fakeDeps({ script: () => turnFail("rate_limited") });
    const out = await run(never.deps, [plan(), plan()]);
    expect(never.log.slept).toHaveLength(RATE_RETRIES);
    expect(never.log.turns).toHaveLength(RATE_RETRIES + 1);
    expect(out.state.items.map((i) => i.status)).toEqual(["failed", "skipped"]);
    expect(out.state.stoppedBy).toBe("rate_limited");
  });

  test("a turn with no answer at all (a cut, a dropped connection, a call that threw) fails that conversation only", async () => {
    for (const script of [
      () => null,
      () => "<html>504</html>",
      () => {
        throw new Error("offline");
      },
    ]) {
      const { deps } = fakeDeps({ script: script as never });
      const out = await run(deps, [plan(), plan()]);
      expect(out.state.items.map((i) => [i.status, i.error])).toEqual([
        ["failed", "unknown"],
        ["failed", "unknown"],
      ]);
      expect(out.state.stoppedBy).toBeNull();
    }
  });

  test("«Parar»: what is running ends as stopped and the rest is skipped", async () => {
    let calls = 0;
    const { deps } = fakeDeps({
      stopped: () => calls >= 1,
      script: () => {
        calls++;
        return turnOk("una");
      },
    });
    const out = await run(deps, [plan({ clientTurns: ["a", "b"] }), plan()]);
    expect(out.state.items.map((i) => [i.status, i.error])).toEqual([
      ["failed", "stopped"],
      ["skipped", null],
    ]);
    expect(out.state.stoppedBy).toBe("user");
    // Pressed before it began: nothing is started.
    const none = fakeDeps({ stopped: () => true });
    const early = await run(none.deps, [plan()]);
    expect(none.log.started).toEqual([]);
    expect(early.state.items.map((i) => i.status)).toEqual(["skipped"]);
  });

  test("it never throws, whatever the dependencies do", async () => {
    const { deps } = fakeDeps({
      async start() {
        throw new Error("boom");
      },
    });
    const out = await run(deps, [plan()]);
    expect(out.state.phase).toBe("finished");
    expect(out.state.stoppedBy).toBe("unknown");
  });
});
