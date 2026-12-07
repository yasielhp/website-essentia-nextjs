import { checkPlainText } from "./plain-text";
import {
  parseTurnResponse,
  turnErrorOf,
  type KnownTurnError,
  type TurnOutcome,
} from "./route-client";
import type { LineRating } from "./rating-state";
import type { SessionReply } from "./playground";
import type {
  AgentLocale,
  PromptSource,
  TranscriptEntry,
  TurnTrace,
} from "./types";

/**
 * The playground's chat, as the screen holds it: who the pretend client is,
 * which prompt answers, the conversation, the caps and the ratings, and the
 * way one message is sent. PURE and client-safe (the screen imports it; of the
 * server's modules only TYPES are taken): the component draws this state and
 * presses the buttons, and the tests drive it without a browser.
 *
 * ONE PROMPT AND ONE CLIENT PER CONVERSATION. Changing who the client is or
 * which prompt answers starts a new conversation (the server makes a session
 * with the text it has at that moment, and keeps the choice for the whole
 * conversation), so the chat is emptied: a conversation that went on under
 * another choice would say one thing and test another.
 *
 * THE SERVER'S WORDS FOR POSITIONS. A line's `index` is the one the server
 * returned, never one counted here: a rating is attached to it, and the server
 * judges it against its own transcript.
 *
 * WHAT IS UNKNOWN IS ASKED. A turn whose call came back as something that is
 * not an answer (the platform's cut at sixty seconds, a dropped connection,
 * the server's own `timeout` or `failed` or `stale`) may have been carried out
 * and paid for. The chat then reads the conversation from the server again and
 * shows THAT, instead of guessing which lines exist or what was spent.
 */

/** The longest message the pretend client sends: a WhatsApp message's own. */
export const CHAT_TEXT_MAX = 4096;
/** Turns in one conversation (the server's own limit, said before the first). */
export const CHAT_TURN_LIMIT = 30;

export type ChatPersona =
  | { kind: "fictional"; locale: AgentLocale | null }
  | {
      kind: "contact";
      contactId: string;
      /** What the screen calls her: her name, else her address. */
      label: string;
    };

export type ChatLine =
  | { index: number; role: "client"; text: string; at: string }
  | {
      index: number;
      role: "agent";
      text: string;
      at: string;
      trace: TurnTrace;
    };

export type ChatSession = {
  id: string;
  promptVersion: number;
  promptSource: PromptSource;
  turns: number;
  turnsLeft: number;
  /** Fractional cents this conversation has cost. */
  costCents: number;
};

export type ChatErrorKey = KnownTurnError | "unknown";

export type ChatFailure = {
  key: ChatErrorKey;
  /** What the agent did before it failed, when it got that far. */
  trace: TurnTrace | null;
  /** Whatever the model had written; never sent on. */
  partialText: string | null;
  /** What the failed call cost. */
  costCents: number | null;
};

export type ChatBudget = { spentCents: number; capCents: number };

export type ChatState = {
  persona: ChatPersona;
  source: PromptSource;
  session: ChatSession | null;
  lines: ChatLine[];
  /** The text being sent right now; drawn as the client's bubble, waiting. */
  pending: string | null;
  failure: ChatFailure | null;
  budget: ChatBudget | null;
  /** The ratings, by the index of the line they are about. */
  ratings: Record<number, LineRating>;
};

export const INITIAL_CHAT: ChatState = {
  persona: { kind: "fictional", locale: null },
  source: "draft",
  session: null,
  lines: [],
  pending: null,
  failure: null,
  budget: null,
  ratings: {},
};

// ---------------------------------------------------------------------------
// What may be sent
// ---------------------------------------------------------------------------

/** The text as the server will judge it (plain text, 1 to 4096), trimmed. */
export function checkChatText(
  raw: string,
): { ok: true; text: string } | { ok: false } {
  const checked = checkPlainText(raw.trim(), {
    max: CHAT_TEXT_MAX,
    multiline: true,
  });
  return checked.ok ? { ok: true, text: checked.text } : { ok: false };
}

/** The persona as `startAgentPlaygroundSession` takes it. */
export function personaInput(persona: ChatPersona) {
  return persona.kind === "fictional"
    ? persona.locale
      ? { kind: "fictional" as const, locale: persona.locale }
      : { kind: "fictional" as const }
    : { kind: "contact" as const, contactId: persona.contactId };
}

export function dailyCapReached(budget: ChatBudget | null): boolean {
  return budget !== null && budget.spentCents >= budget.capCents;
}

/** Whether the conversation has no turns left. */
export function turnLimitReached(state: ChatState): boolean {
  return state.session !== null && state.session.turnsLeft <= 0;
}

export type SendBlock =
  "not_configured" | "pending" | "empty" | "turn_limit" | "daily_cap";

/** Why a message cannot be sent now, or null when it can. */
export function sendBlock(
  state: ChatState,
  text: string,
  configured: boolean,
): SendBlock | null {
  if (!configured) return "not_configured";
  if (state.pending !== null) return "pending";
  if (!checkChatText(text).ok) return "empty";
  if (turnLimitReached(state)) return "turn_limit";
  if (dailyCapReached(state.budget)) return "daily_cap";
  return null;
}

/**
 * A failure after which only a new conversation helps: the prompt it was made
 * on changed, or it has no turns left, or the contact it pretended to be is
 * gone.
 */
export function needsNewConversation(failure: ChatFailure | null): boolean {
  return (
    failure !== null &&
    (failure.key === "prompt_changed" ||
      failure.key === "turn_limit" ||
      failure.key === "contact_not_found")
  );
}

// ---------------------------------------------------------------------------
// The state
// ---------------------------------------------------------------------------

export type ChatAction =
  | { type: "persona"; persona: ChatPersona }
  | { type: "source"; source: PromptSource }
  | { type: "reset" }
  | { type: "budget"; budget: ChatBudget }
  | { type: "sending"; text: string }
  | { type: "sessionStarted"; session: ChatSession }
  | {
      type: "turnOk";
      /** The text the client sent, as it was sent. */
      text: string;
      /** When it was sent (the screen's clock; the server keeps its own). */
      sentAt: string;
      outcome: Extract<TurnOutcome, { kind: "ok" }>;
    }
  | { type: "turnFailed"; failure: ChatFailure; spentCents: number | null }
  /** The server's own account of the conversation, read after a doubt. */
  | {
      type: "synced";
      session: ChatSession;
      transcript: TranscriptEntry[];
    }
  | { type: "rating"; index: number; rating: LineRating }
  | { type: "clearFailure" };

function emptied(state: ChatState): ChatState {
  return {
    ...state,
    session: null,
    lines: [],
    pending: null,
    failure: null,
    ratings: {},
  };
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case "persona":
      return emptied({ ...state, persona: action.persona });
    case "source":
      return emptied({ ...state, source: action.source });
    case "reset":
      return emptied(state);
    case "budget":
      return { ...state, budget: action.budget };
    case "sending":
      return { ...state, pending: action.text, failure: null };
    case "sessionStarted":
      return { ...state, session: action.session };
    case "turnOk": {
      const { outcome } = action;
      const client: ChatLine = {
        index: outcome.clientIndex,
        role: "client",
        text: action.text,
        at: action.sentAt,
      };
      const agent: ChatLine = {
        index: outcome.message.index,
        role: "agent",
        text: outcome.message.text,
        at: outcome.message.at,
        trace: outcome.trace,
      };
      return {
        ...state,
        pending: null,
        failure: null,
        lines: [...state.lines, client, agent],
        session: state.session
          ? {
              ...state.session,
              turns: outcome.usage.turns,
              turnsLeft: outcome.usage.turnsLeft,
              costCents: outcome.usage.sessionCostCents,
            }
          : state.session,
        budget: {
          spentCents: outcome.usage.dailyCostCents,
          capCents: outcome.usage.dailyCapCents,
        },
      };
    }
    case "turnFailed":
      return {
        ...state,
        pending: null,
        failure: action.failure,
        budget:
          action.spentCents !== null && state.budget
            ? { ...state.budget, spentCents: action.spentCents }
            : state.budget,
      };
    case "synced":
      return {
        ...state,
        pending: null,
        session: action.session,
        lines: action.transcript.map((line): ChatLine =>
          line.role === "client"
            ? {
                index: line.index,
                role: "client",
                text: line.text,
                at: line.at,
              }
            : {
                index: line.index,
                role: "agent",
                text: line.text,
                at: line.at,
                trace: line.trace,
              },
        ),
      };
    case "rating":
      return {
        ...state,
        ratings: { ...state.ratings, [action.index]: action.rating },
      };
    case "clearFailure":
      return { ...state, failure: null };
  }
}

// ---------------------------------------------------------------------------
// Sending a message
// ---------------------------------------------------------------------------

/** What the chat needs from the outside; the screen hands in the real ones. */
export type ChatDeps = {
  /** `startAgentPlaygroundSession`. */
  start(input: {
    persona: ReturnType<typeof personaInput>;
    source: PromptSource;
  }): Promise<SessionReply>;
  /**
   * `POST /api/dashboard/whatsapp-agent/turn`: the answer's text, or null when
   * there was none (the connection dropped).
   */
  turn(input: { sessionId: string; text: string }): Promise<string | null>;
  /** `getAgentPlaygroundSession`. */
  read(sessionId: string): Promise<SessionReply>;
  now(): Date;
};

function sessionOf(reply: Extract<SessionReply, { ok: true }>): ChatSession {
  const { session } = reply;
  return {
    id: session.id,
    promptVersion: session.promptVersion,
    promptSource: session.promptSource,
    turns: session.turns,
    turnsLeft: session.turnsLeft,
    costCents: session.costCents,
  };
}

/** The errors after which what the server holds is worth reading again. */
const DOUBTFUL: readonly ChatErrorKey[] = [
  "unknown",
  "timeout",
  "failed",
  "stale",
];

const failureOf = (
  key: ChatErrorKey,
  extra: Partial<Omit<ChatFailure, "key">> = {},
): ChatFailure => ({
  key,
  trace: null,
  partialText: null,
  costCents: null,
  ...extra,
});

/**
 * Sends one message: starts the conversation when there is none, runs the
 * turn, and says what happened through `dispatch`, one action at a time, in
 * the order they should reach the screen. Never throws.
 */
export async function runSend(
  deps: ChatDeps,
  state: Pick<ChatState, "persona" | "source" | "session">,
  text: string,
  dispatch: (action: ChatAction) => void,
): Promise<void> {
  const checked = checkChatText(text);
  if (!checked.ok) return;
  dispatch({ type: "sending", text: checked.text });

  try {
    let session = state.session;
    if (!session) {
      const started = await deps.start({
        persona: personaInput(state.persona),
        source: state.source,
      });
      if (!started.ok) {
        dispatch({
          type: "turnFailed",
          failure: failureOf(turnErrorOf(started.error)),
          spentCents: null,
        });
        return;
      }
      session = sessionOf(started);
      dispatch({ type: "sessionStarted", session });
    }

    const sentAt = deps.now().toISOString();
    let raw: string | null = null;
    try {
      raw = await deps.turn({ sessionId: session.id, text: checked.text });
    } catch {
      raw = null;
    }
    const outcome: TurnOutcome =
      raw === null ? { kind: "unknown" } : parseTurnResponse(raw);

    if (outcome.kind === "ok") {
      dispatch({ type: "turnOk", text: checked.text, sentAt, outcome });
      return;
    }

    const key: ChatErrorKey =
      outcome.kind === "unknown" ? "unknown" : outcome.error;
    dispatch({
      type: "turnFailed",
      failure:
        outcome.kind === "failed"
          ? failureOf(key, {
              trace: outcome.trace,
              partialText: outcome.partialText,
              costCents: outcome.usage?.costCents ?? null,
            })
          : failureOf(key),
      spentCents:
        outcome.kind === "failed"
          ? (outcome.usage?.dailyCostCents ?? null)
          : null,
    });

    // The call may have been carried out: the server's account decides.
    if (DOUBTFUL.includes(key)) {
      const read = await deps.read(session.id);
      if (read.ok) {
        dispatch({
          type: "synced",
          session: sessionOf(read),
          transcript: read.session.transcript,
        });
      }
    }
  } catch {
    // Nothing here is supposed to throw; if it does the chat says it did not
    // go, never that it crashed.
    dispatch({
      type: "turnFailed",
      failure: failureOf("failed"),
      spentCents: null,
    });
  }
}
