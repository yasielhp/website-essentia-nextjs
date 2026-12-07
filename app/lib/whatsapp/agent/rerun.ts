import {
  parseTurnResponse,
  turnErrorOf,
  type KnownTurnError,
} from "./route-client";
import type { FeedbackDetail } from "./feedback";
import type { SessionReply } from "./playground";
import type { AgentLocale, TranscriptEntry } from "./types";

/**
 * «Repetir con el borrador»: the saved conversations are run again, their
 * pretend client's turns one after another, against the CURRENT DRAFT, so the
 * answer that comes out now can be set beside the one that was rated and the
 * one that was asked for. It is the check that fixing one thing did not spoil
 * another, and the list that is repeated before the agent is ever switched on.
 * PURE and client-safe (the screen imports it; of the server's modules only
 * TYPES are taken).
 *
 * IT IS DRIVEN FROM THE SCREEN, ONE TURN PER REQUEST, and that is on purpose:
 * a call to the model can take most of a minute and the platform cuts a
 * request at 60 seconds, so a whole conversation (several turns) could never be
 * one request. Each turn is an ordinary turn of the playground
 * (`POST …/turn`) in a conversation of its own, so everything that governs a
 * turn governs this too, with no second set of rules to keep in step: only an
 * administrator, the day's cap on spending, the brake of turns per minute and
 * of conversations per ten minutes, thirty turns a conversation, the prompt it
 * was made with (a draft edited while the run is going is `prompt_changed`,
 * and the run stops: a run across two texts would prove nothing), and what
 * each call cost recorded in the conversation it belongs to. Nothing is sent
 * to WhatsApp, no real conversation is touched, and the conversations it
 * makes are the administrator's own, listed like any other.
 *
 * WHAT IS SENT TO THE MODEL: the pretend client's words of the saved
 * conversation, as the playground sends any. A conversation that was held as
 * an existing contact is run as that contact again (the agent reads HER
 * bookings again), which is why the screen says so before it begins.
 *
 * MARKS. The administrator marks each result «Bien» or «Todavía no». The marks
 * live on the screen only: they are not saved, and the corrections' own status
 * (resolved, dismissed) is a separate decision she takes by hand.
 */

/** Conversations one run may repeat: the brake of 20 new ones per ten minutes is shared with her own tests. */
export const RERUN_MAX_ITEMS = 8;
/** The pretend client's messages one run may send in all: at 12 a minute, a few minutes. */
export const RERUN_MAX_TURNS = 40;
/** The estimate is shown, and above this many cents it must be confirmed. */
export const RERUN_CONFIRM_ABOVE_CENTS = 10;
/** A turn costs 1 to 3 cents; it never estimates under one. */
export const MIN_TURN_CENTS = 1;
/** A longer prompt, an extra tool call: the estimate leaves room for it. */
export const ESTIMATE_MARGIN = 1.25;

/** How many times a turn that hit the brake is tried again, and how long to wait. */
export const RATE_RETRIES = 6;
export const RATE_WAIT_MS = 6_000;

// ---------------------------------------------------------------------------
// The plan
// ---------------------------------------------------------------------------

export type RerunPersona =
  | { kind: "fictional"; locale?: AgentLocale }
  | { kind: "contact"; contactId: string };

export type RerunPlan = {
  feedbackId: string;
  rating: "good" | "bad";
  persona: RerunPersona;
  /** What the pretend client said, in order. */
  clientTurns: string[];
  /** The answer that was rated. */
  previousAnswer: string;
  /** What should have been said; null for a «Bien». */
  expectedText: string | null;
  /** What the conversation cost when it was held. */
  previousCostCents: number;
};

export type PlanRefusal =
  /** A conversation of the inbox (phase 2b): there is nothing to replay it with yet. */
  | "not_playground"
  /** The snapshot holds no message of the pretend client. */
  | "no_turns"
  /** The snapshot is not a conversation that ends in the agent's answer. */
  | "shape";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function personaOf(raw: unknown): RerunPersona {
  const persona = raw as Record<string, unknown> | null;
  if (
    persona?.kind === "contact" &&
    typeof persona.contact_id === "string" &&
    UUID.test(persona.contact_id)
  ) {
    return { kind: "contact", contactId: persona.contact_id };
  }
  return persona?.locale === "es" || persona?.locale === "en"
    ? { kind: "fictional", locale: persona.locale }
    : { kind: "fictional" };
}

const costOf = (line: TranscriptEntry): number =>
  line.role === "agent" &&
  typeof line.trace?.costCents === "number" &&
  Number.isFinite(line.trace.costCents)
    ? line.trace.costCents
    : 0;

/** The plan to repeat what a rating saved, or why it cannot be. */
export function planOf(
  detail: Pick<
    FeedbackDetail,
    "id" | "rating" | "expectedText" | "source" | "context"
  >,
): { ok: true; plan: RerunPlan } | { ok: false; reason: PlanRefusal } {
  if (detail.source !== "playground") {
    return { ok: false, reason: "not_playground" };
  }
  const lines = Array.isArray(detail.context?.transcript)
    ? detail.context.transcript
    : [];
  const rated = lines.at(-1);
  if (!rated || rated.role !== "agent" || typeof rated.text !== "string") {
    return { ok: false, reason: "shape" };
  }
  const clientTurns = lines.flatMap((line) =>
    line.role === "client" && typeof line.text === "string" ? [line.text] : [],
  );
  if (clientTurns.length === 0) return { ok: false, reason: "no_turns" };
  return {
    ok: true,
    plan: {
      feedbackId: detail.id,
      rating: detail.rating,
      persona: personaOf(detail.context.persona),
      clientTurns,
      previousAnswer: rated.text,
      expectedText: detail.expectedText,
      previousCostCents: lines.reduce((sum, line) => sum + costOf(line), 0),
    },
  };
}

export type Estimate = {
  /** Messages the pretend client will send in all. */
  turns: number;
  conversations: number;
  /** Fractional cents, with a margin. */
  cents: number;
};

/** What the run is expected to cost: what each conversation cost when it was held, never less than a cent a turn. */
export function estimateRerun(plans: readonly RerunPlan[]): Estimate {
  let turns = 0;
  let cents = 0;
  for (const plan of plans) {
    turns += plan.clientTurns.length;
    cents += Math.max(
      plan.previousCostCents,
      plan.clientTurns.length * MIN_TURN_CENTS,
    );
  }
  return {
    turns,
    conversations: plans.length,
    cents: cents * ESTIMATE_MARGIN,
  };
}

export const needsConfirmation = (estimate: Estimate): boolean =>
  estimate.cents > RERUN_CONFIRM_ABOVE_CENTS;

export type RerunLimit = "too_many_conversations" | "too_many_turns";

/** Whether a run this big may begin; the brakes decide the rest. */
export function limitOf(plans: readonly RerunPlan[]): RerunLimit | null {
  if (plans.length > RERUN_MAX_ITEMS) return "too_many_conversations";
  const turns = plans.reduce((sum, plan) => sum + plan.clientTurns.length, 0);
  return turns > RERUN_MAX_TURNS ? "too_many_turns" : null;
}

/** The run may not fit in what is left of the day's cap. */
export function exceedsBudget(
  estimate: Estimate,
  budget: { spentCents: number; capCents: number } | null,
): boolean {
  return (
    budget !== null && budget.spentCents + estimate.cents > budget.capCents
  );
}

// ---------------------------------------------------------------------------
// The state of a run
// ---------------------------------------------------------------------------

/** `stopped`: the person pressed «Parar» while this conversation was running. */
export type RerunError = KnownTurnError | "unknown" | "stopped";

export type RerunStatus =
  | "queued"
  | "running"
  | "done"
  | "failed"
  /** Not begun: the run stopped before it, for a reason of its own. */
  | "skipped";

export type RerunMark = "ok" | "not_ok";

export type RerunItem = {
  plan: RerunPlan;
  status: RerunStatus;
  turnsDone: number;
  /** The answer to the last of the pretend client's messages. */
  newAnswer: string | null;
  error: RerunError | null;
  /** What this conversation cost now, fractional cents. */
  costCents: number;
  mark: RerunMark | null;
};

export type RerunRun = {
  phase: "idle" | "running" | "finished";
  items: RerunItem[];
  /** Why the whole run stopped early, if it did. */
  stoppedBy: RerunError | "user" | null;
};

export const IDLE_RUN: RerunRun = { phase: "idle", items: [], stoppedBy: null };

export type RerunAction =
  | { type: "begin"; plans: readonly RerunPlan[] }
  | { type: "itemStart"; index: number }
  /** A call to the model was made; `ok` when it answered (a failed one can still cost). */
  | { type: "itemTurn"; index: number; costCents: number; ok: boolean }
  | { type: "itemDone"; index: number; answer: string }
  | { type: "itemFailed"; index: number; error: RerunError }
  /** Everything not begun yet is `skipped`, and the run says why. */
  | { type: "stop"; by: RerunError | "user" }
  | { type: "finished" }
  | { type: "mark"; index: number; mark: RerunMark | null }
  | { type: "clear" };

export function rerunReducer(state: RerunRun, action: RerunAction): RerunRun {
  const update = (
    index: number,
    patch: (item: RerunItem) => RerunItem,
  ): RerunRun => ({
    ...state,
    items: state.items.map((item, i) => (i === index ? patch(item) : item)),
  });
  switch (action.type) {
    case "begin":
      return {
        phase: "running",
        stoppedBy: null,
        items: action.plans.map((plan) => ({
          plan,
          status: "queued",
          turnsDone: 0,
          newAnswer: null,
          error: null,
          costCents: 0,
          mark: null,
        })),
      };
    case "itemStart":
      return update(action.index, (item) => ({ ...item, status: "running" }));
    case "itemTurn":
      return update(action.index, (item) => ({
        ...item,
        turnsDone: item.turnsDone + (action.ok ? 1 : 0),
        costCents: item.costCents + action.costCents,
      }));
    case "itemDone":
      return update(action.index, (item) => ({
        ...item,
        status: "done",
        newAnswer: action.answer,
      }));
    case "itemFailed":
      return update(action.index, (item) => ({
        ...item,
        status: "failed",
        error: action.error,
      }));
    case "stop":
      return {
        ...state,
        stoppedBy: state.stoppedBy ?? action.by,
        items: state.items.map((item) =>
          item.status === "queued" ? { ...item, status: "skipped" } : item,
        ),
      };
    case "finished":
      return { ...state, phase: "finished" };
    case "mark":
      return update(action.index, (item) =>
        item.status === "done" ? { ...item, mark: action.mark } : item,
      );
    case "clear":
      return IDLE_RUN;
  }
}

export type RerunSummary = {
  total: number;
  done: number;
  failed: number;
  skipped: number;
  ok: number;
  notOk: number;
  /** Done and not yet marked either way. */
  unmarked: number;
  costCents: number;
};

export function summaryOf(items: readonly RerunItem[]): RerunSummary {
  const count = (status: RerunStatus) =>
    items.filter((item) => item.status === status).length;
  const done = items.filter((item) => item.status === "done");
  return {
    total: items.length,
    done: done.length,
    failed: count("failed"),
    skipped: count("skipped"),
    ok: done.filter((item) => item.mark === "ok").length,
    notOk: done.filter((item) => item.mark === "not_ok").length,
    unmarked: done.filter((item) => item.mark === null).length,
    costCents: items.reduce((sum, item) => sum + item.costCents, 0),
  };
}

// ---------------------------------------------------------------------------
// Running it
// ---------------------------------------------------------------------------

/** What the run needs from the outside; the screen hands in the real ones. */
export type RerunDeps = {
  /** `startAgentPlaygroundSession`, always on the draft. */
  start(input: {
    persona: RerunPersona;
    source: "draft";
  }): Promise<SessionReply>;
  /** `POST …/turn`: the answer's text, or null when there was none. */
  turn(input: { sessionId: string; text: string }): Promise<string | null>;
  sleep(ms: number): Promise<void>;
  /** True once the person pressed «Parar». */
  stopped(): boolean;
};

/** The errors after which no other conversation could be run either. */
const STOPS_THE_RUN: readonly RerunError[] = [
  "daily_cap",
  "not_configured",
  "forbidden",
  "no_prompt",
  "prompt_changed",
  // The brake of new conversations: waiting is the answer, not going on.
  "rate_limited",
];

/**
 * Runs the plans one after another and tells the screen through `dispatch`.
 * A conversation that fails is marked and the next goes on; a failure that
 * would be the same for every conversation (no key, the cap, no session, the
 * draft edited meanwhile) stops the run and the rest are `skipped`. Never
 * throws.
 */
export async function runRerun(
  deps: RerunDeps,
  plans: readonly RerunPlan[],
  dispatch: (action: RerunAction) => void,
): Promise<void> {
  dispatch({ type: "begin", plans });
  // The text the first conversation was made on. A turn already refuses a
  // conversation whose own text changed, but a NEW conversation takes the draft
  // as it is when it starts, so an edit between two of them would put the
  // results side by side on two texts and prove nothing.
  let promptHash: string | null = null;
  try {
    for (const [index, plan] of plans.entries()) {
      if (deps.stopped()) {
        dispatch({ type: "stop", by: "user" });
        break;
      }
      dispatch({ type: "itemStart", index });

      const started = await deps.start({
        persona: plan.persona,
        source: "draft",
      });
      if (started.ok && typeof started.session.promptHash === "string") {
        if (promptHash === null) {
          promptHash = started.session.promptHash;
        } else if (started.session.promptHash !== promptHash) {
          dispatch({ type: "itemFailed", index, error: "prompt_changed" });
          dispatch({ type: "stop", by: "prompt_changed" });
          break;
        }
      }
      const result = started.ok
        ? await replay(deps, started.session.id, plan, (costCents, ok) =>
            dispatch({ type: "itemTurn", index, costCents, ok }),
          )
        : ({ kind: "failed", error: turnErrorOf(started.error) } as const);

      if (result.kind === "done") {
        dispatch({ type: "itemDone", index, answer: result.answer });
        continue;
      }
      dispatch({ type: "itemFailed", index, error: result.error });
      if (result.error === "stopped") {
        dispatch({ type: "stop", by: "user" });
        break;
      }
      if (STOPS_THE_RUN.includes(result.error)) {
        dispatch({ type: "stop", by: result.error });
        break;
      }
    }
  } catch {
    dispatch({ type: "stop", by: "unknown" });
  }
  dispatch({ type: "finished" });
}

/** All the pretend client's messages of one plan, in a conversation of its own. */
async function replay(
  deps: RerunDeps,
  sessionId: string,
  plan: RerunPlan,
  onCall: (costCents: number, ok: boolean) => void,
): Promise<
  { kind: "done"; answer: string } | { kind: "failed"; error: RerunError }
> {
  let answer: string | null = null;
  for (const text of plan.clientTurns) {
    if (deps.stopped()) return { kind: "failed", error: "stopped" };
    const turn = await turnWithPatience(deps, sessionId, text);
    // A call that failed after it reached the model was billed all the same.
    if (turn.costCents > 0 || turn.kind === "ok") {
      onCall(turn.costCents, turn.kind === "ok");
    }
    if (turn.kind === "failed") return { kind: "failed", error: turn.error };
    answer = turn.reply;
  }
  return answer === null
    ? { kind: "failed", error: "unknown" }
    : { kind: "done", answer };
}

type TurnResult =
  | { kind: "ok"; reply: string; costCents: number }
  | { kind: "failed"; error: RerunError; costCents: number };

/** One turn, waited for again while the brake of turns per minute says wait. */
async function turnWithPatience(
  deps: RerunDeps,
  sessionId: string,
  text: string,
): Promise<TurnResult> {
  for (let attempt = 0; ; attempt++) {
    let raw: string | null = null;
    try {
      raw = await deps.turn({ sessionId, text });
    } catch {
      raw = null;
    }
    const outcome =
      raw === null ? ({ kind: "unknown" } as const) : parseTurnResponse(raw);
    if (outcome.kind === "ok") {
      return {
        kind: "ok",
        reply: outcome.message.text,
        costCents: outcome.usage.costCents,
      };
    }
    if (outcome.kind === "unknown") {
      return { kind: "failed", error: "unknown", costCents: 0 };
    }
    if (outcome.error === "rate_limited" && attempt < RATE_RETRIES) {
      if (deps.stopped()) {
        return { kind: "failed", error: "stopped", costCents: 0 };
      }
      await deps.sleep(RATE_WAIT_MS);
      continue;
    }
    return {
      kind: "failed",
      error: outcome.error,
      costCents: outcome.usage?.costCents ?? 0,
    };
  }
}
