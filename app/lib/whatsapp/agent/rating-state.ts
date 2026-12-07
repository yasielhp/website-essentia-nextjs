import { checkPlainText } from "./plain-text";
import {
  FEEDBACK_REASONS,
  type FeedbackRating,
  type FeedbackReason,
} from "./types";
import type { RateReply } from "./feedback";

/**
 * «Bien» and «Mal» on an answer of the agent: what the buttons send, what the
 * «¿Qué tendría que haber dicho?» window holds and decides, and what each
 * answer of the server becomes on screen. PURE and client-safe (the screen
 * imports it; of the server's modules only TYPES are taken).
 *
 * THE SERVER DECIDES, and this says the same thing before it does so the
 * window can show the problem while the person is still writing: what the
 * agent should have said is trimmed first, then it must be plain text of 1 to
 * 2000 characters counted as the database counts them (code points, line
 * breaks as `\n`). A «Bien» carries nothing but an optional note; a «Mal»
 * carries the correction and, optionally, one of the reasons. Nothing that
 * decides what is stored is ever sent: not the source, not the author, not the
 * status, not the version, not the conversation (the server builds the
 * snapshot from what it holds).
 */

/** The limits of the table's CHECKs, and of the server's schema. */
export const EXPECTED_TEXT_MAX = 2000;
export const RATING_NOTE_MAX = 2000;

/** The reasons of a «Mal», in the order the window lists them. */
export const RATING_REASONS: readonly FeedbackReason[] = FEEDBACK_REASONS;

/** Characters as the database counts them: code points, `\n` for a line break. */
export function countChars(text: string): number {
  return Array.from(text.replace(/\r\n?/g, "\n")).length;
}

export type ExpectedProblem = "empty" | "too_long" | "characters";

/** What the agent should have said, as the server will judge it. */
export function checkExpected(
  raw: string,
): { ok: true; text: string } | { ok: false; problem: ExpectedProblem } {
  const checked = checkPlainText(raw.trim(), {
    max: EXPECTED_TEXT_MAX,
    multiline: true,
  });
  return checked.ok
    ? { ok: true, text: checked.text }
    : { ok: false, problem: checked.reason };
}

// ---------------------------------------------------------------------------
// What is sent
// ---------------------------------------------------------------------------

export type RateInput = {
  sessionId: string;
  messageIndex: number;
  rating: FeedbackRating;
  expectedText?: string;
  reason?: FeedbackReason;
  note?: string;
};

/** «Bien»: saved at once. The note, when there is one, is all it adds. */
export function goodInput(
  sessionId: string,
  messageIndex: number,
  note?: string,
): RateInput {
  const text = note?.trim() ?? "";
  return {
    sessionId,
    messageIndex,
    rating: "good",
    ...(text ? { note: text } : {}),
  };
}

/** «Mal»: the correction (required) and, when chosen, the reason. */
export function badInput(
  sessionId: string,
  messageIndex: number,
  expectedText: string,
  reason: FeedbackReason | "",
  note?: string,
): RateInput {
  const text = note?.trim() ?? "";
  return {
    sessionId,
    messageIndex,
    rating: "bad",
    expectedText: expectedText.trim(),
    ...(reason ? { reason } : {}),
    ...(text ? { note: text } : {}),
  };
}

// ---------------------------------------------------------------------------
// What an answer of the server becomes
// ---------------------------------------------------------------------------

/** Every way saving a rating can fail, said in the window's words. */
export type RateProblem =
  | ExpectedProblem
  | "invalid"
  | "forbidden"
  | "not_found"
  | "not_rateable"
  | "timeout"
  | "failed";

export const RATE_PROBLEMS: readonly RateProblem[] = [
  "empty",
  "too_long",
  "characters",
  "invalid",
  "forbidden",
  "not_found",
  "not_rateable",
  "timeout",
  "failed",
];

/** A rating as the screen holds it, under the answer it is about. */
export type LineRating = {
  rating: FeedbackRating;
  expectedText: string | null;
  reason: FeedbackReason | null;
  note: string | null;
};

export type RateOutcome =
  | { kind: "saved"; rating: LineRating }
  | { kind: "problem"; problem: RateProblem };

/** What a reply of `rateAgentMessage` means. */
export function rateOutcome(reply: RateReply): RateOutcome {
  if (reply.ok) {
    const { feedback } = reply;
    return {
      kind: "saved",
      rating: {
        rating: feedback.rating,
        expectedText: feedback.expectedText,
        reason: feedback.reason,
        note: feedback.note,
      },
    };
  }
  switch (reply.error) {
    case "invalid":
      return {
        kind: "problem",
        problem:
          (reply.field === "expectedText" || reply.field === "note") &&
          reply.reason
            ? reply.reason
            : "invalid",
      };
    case "forbidden":
    case "not_found":
    case "not_rateable":
    case "timeout":
      return { kind: "problem", problem: reply.error };
    default:
      return { kind: "problem", problem: "failed" };
  }
}

/** The outcome of a call that threw: the screen never shows an exception. */
export const RATE_CALL_FAILED: RateOutcome = {
  kind: "problem",
  problem: "failed",
};

// ---------------------------------------------------------------------------
// The window of a «Mal»
// ---------------------------------------------------------------------------

export type BadModal = {
  /** The line being rated; null while the window is closed. */
  messageIndex: number | null;
  text: string;
  reason: FeedbackReason | "";
  saving: boolean;
  /** Why the last save did not land; shown inside the window. */
  problem: RateProblem | null;
  /** The person has pressed Save at least once: only then is a problem shouted. */
  submitted: boolean;
};

export const CLOSED_MODAL: BadModal = {
  messageIndex: null,
  text: "",
  reason: "",
  saving: false,
  problem: null,
  submitted: false,
};

export type BadModalAction =
  /** `existing` is the rating the line already has: changing it starts from it. */
  | { type: "open"; messageIndex: number; existing?: LineRating | null }
  | { type: "text"; text: string }
  | { type: "reason"; reason: FeedbackReason | "" }
  | { type: "submit" }
  | { type: "problem"; problem: RateProblem }
  /** The save landed: the window closes whatever it was doing. */
  | { type: "saved" }
  | { type: "close" };

export function badModalReducer(
  state: BadModal,
  action: BadModalAction,
): BadModal {
  switch (action.type) {
    case "open":
      return {
        ...CLOSED_MODAL,
        messageIndex: action.messageIndex,
        text:
          action.existing?.rating === "bad"
            ? (action.existing.expectedText ?? "")
            : "",
        reason:
          action.existing?.rating === "bad"
            ? (action.existing.reason ?? "")
            : "",
      };
    case "text":
      // Typing again clears what the last attempt said was wrong.
      return state.saving
        ? state
        : { ...state, text: action.text, problem: null };
    case "reason":
      return state.saving ? state : { ...state, reason: action.reason };
    case "submit":
      return { ...state, submitted: true, saving: true, problem: null };
    case "problem":
      return { ...state, saving: false, problem: action.problem };
    case "saved":
      return CLOSED_MODAL;
    case "close":
      // Escape and Cancel while it is saving are not honoured: a write begun
      // is finished, and its answer closes the window.
      return state.saving ? state : CLOSED_MODAL;
  }
}

/**
 * What the window shows about the text: the counter, and the problem while
 * there is one (after a first press of Save, or once it is too long, which no
 * one needs to be told twice).
 */
export function expectedView(state: BadModal): {
  count: number;
  over: boolean;
  problem: ExpectedProblem | null;
  canSubmit: boolean;
} {
  const count = countChars(state.text.trim());
  const checked = checkExpected(state.text);
  const problem = checked.ok ? null : checked.problem;
  return {
    count,
    over: count > EXPECTED_TEXT_MAX,
    problem,
    canSubmit: checked.ok && !state.saving,
  };
}
