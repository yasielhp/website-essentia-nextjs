import type { PromptView } from "./prompts";
import type { TurnError, TurnUsage } from "./playground";
import type { SuggestError, SuggestUsage } from "./suggest";
import type { TurnTrace } from "./types";

/**
 * How the screens read the two routes that call the model
 * (`POST /api/dashboard/whatsapp-agent/turn` and `…/suggest`). PURE and
 * client-safe: only TYPES are taken from the server's modules (erased when the
 * screen is built), so no server code reaches the browser.
 *
 * A route answers JSON with a status, and `{ ok, … }` is the contract. But
 * the platform can answer something else: at 60 seconds a function is cut off
 * and what comes back is a page of HTML, a gateway's text or nothing. That is
 * `unknown`, never a failure the screen can name: the call may or may not have
 * been carried out and the screen reads the state again before it says
 * anything. A body that is JSON but not what the route says (a missing field,
 * an error word nobody knows) is `unknown` too, or the generic `failed`, never
 * trusted.
 */

/** Every error word of a turn the screen knows how to say. */
export const TURN_ERRORS = [
  "forbidden",
  "failed",
  "timeout",
  "invalid",
  "not_found",
  "rate_limited",
  "busy",
  "stale",
  "not_configured",
  "turn_limit",
  "daily_cap",
  "no_prompt",
  "prompt_changed",
  "contact_not_found",
  "refused",
  "max_tokens",
  "tool_limit",
  "empty_reply",
  "model_error",
] as const satisfies readonly TurnError[];

/** Every error word of a suggestion the screen knows how to say. */
export const SUGGEST_ERRORS = [
  "forbidden",
  "failed",
  "timeout",
  "invalid",
  "rate_limited",
  "not_configured",
  "not_found",
  "not_a_correction",
  "stale",
  "daily_cap",
  "refused",
  "max_tokens",
  "empty_reply",
  "bad_format",
  "no_change",
  "model_error",
] as const satisfies readonly SuggestError[];

// The two lists must name every error the server can answer: a new one on the
// server fails the build here until the screen has a word for it.
type Missing<All, Listed> = Exclude<All, Listed>;
export const TURN_ERRORS_COMPLETE: Missing<
  TurnError,
  (typeof TURN_ERRORS)[number]
> extends never
  ? true
  : never = true;
export const SUGGEST_ERRORS_COMPLETE: Missing<
  SuggestError,
  (typeof SUGGEST_ERRORS)[number]
> extends never
  ? true
  : never = true;

export type KnownTurnError = (typeof TURN_ERRORS)[number];
export type KnownSuggestError = (typeof SUGGEST_ERRORS)[number];

/** The word the screen says for an error of a turn or of starting a conversation; any other is `failed`. */
export function turnErrorOf(word: string): KnownTurnError {
  return (TURN_ERRORS as readonly string[]).includes(word)
    ? (word as KnownTurnError)
    : "failed";
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

function parseJson(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function errorWord<K extends string>(
  body: Record<string, unknown>,
  known: readonly K[],
): K | null {
  return typeof body.error === "string" &&
    (known as readonly string[]).includes(body.error)
    ? (body.error as K)
    : null;
}

// ---------------------------------------------------------------------------
// A turn
// ---------------------------------------------------------------------------

export type TurnOutcome =
  | {
      kind: "ok";
      message: { index: number; text: string; at: string };
      clientIndex: number;
      trace: TurnTrace;
      usage: TurnUsage;
    }
  | {
      kind: "failed";
      error: KnownTurnError;
      /** A turn that reached the model and failed: what it did and cost. */
      trace: TurnTrace | null;
      partialText: string | null;
      usage: {
        costCents: number;
        dailyCostCents: number;
        dailyCapCents: number;
      } | null;
    }
  | { kind: "unknown" };

function readUsage(raw: unknown): TurnUsage | null {
  if (!isRecord(raw)) return null;
  for (const key of [
    "inputTokens",
    "cacheReadTokens",
    "cacheWriteTokens",
    "outputTokens",
    "costCents",
    "sessionCostCents",
    "turns",
    "turnsLeft",
    "dailyCostCents",
    "dailyCapCents",
  ]) {
    if (!finite(raw[key])) return null;
  }
  return raw as unknown as TurnUsage;
}

function readCost(raw: unknown): {
  costCents: number;
  dailyCostCents: number;
  dailyCapCents: number;
} | null {
  if (
    isRecord(raw) &&
    finite(raw.costCents) &&
    finite(raw.dailyCostCents) &&
    finite(raw.dailyCapCents)
  ) {
    return {
      costCents: raw.costCents,
      dailyCostCents: raw.dailyCostCents,
      dailyCapCents: raw.dailyCapCents,
    };
  }
  return null;
}

/** Reads the answer of the turn route. Never throws. */
export function parseTurnResponse(text: string): TurnOutcome {
  const body = parseJson(text);
  if (!body || typeof body.ok !== "boolean") return { kind: "unknown" };
  if (body.ok) {
    const message = body.message;
    const usage = readUsage(body.usage);
    if (
      !isRecord(message) ||
      !finite(message.index) ||
      typeof message.text !== "string" ||
      typeof message.at !== "string" ||
      !finite(body.clientIndex) ||
      !isRecord(body.trace) ||
      !usage
    ) {
      return { kind: "unknown" };
    }
    return {
      kind: "ok",
      message: { index: message.index, text: message.text, at: message.at },
      clientIndex: body.clientIndex,
      trace: body.trace as unknown as TurnTrace,
      usage,
    };
  }
  return {
    kind: "failed",
    error: errorWord(body, TURN_ERRORS) ?? "failed",
    trace: isRecord(body.trace) ? (body.trace as unknown as TurnTrace) : null,
    partialText: typeof body.partialText === "string" ? body.partialText : null,
    usage: readCost(body.usage),
  };
}

// ---------------------------------------------------------------------------
// A suggestion
// ---------------------------------------------------------------------------

export type SuggestOutcome =
  | {
      kind: "ok";
      view: PromptView;
      summary: string;
      previousBody: string;
      corrections: number;
      usage: SuggestUsage;
    }
  | {
      kind: "failed";
      error: KnownSuggestError;
      usage: SuggestUsage | null;
    }
  | { kind: "unknown" };

function readSuggestUsage(raw: unknown): SuggestUsage | null {
  return readCost(raw);
}

/** Reads the answer of the suggestion route. Never throws. */
export function parseSuggestResponse(text: string): SuggestOutcome {
  const body = parseJson(text);
  if (!body || typeof body.ok !== "boolean") return { kind: "unknown" };
  const usage = readSuggestUsage(body.usage);
  if (body.ok) {
    const view = body.view;
    if (
      !isRecord(view) ||
      !isRecord(view.expected) ||
      !isRecord(view.working) ||
      typeof view.working.body !== "string" ||
      typeof body.summary !== "string" ||
      typeof body.previousBody !== "string" ||
      !finite(body.corrections) ||
      !usage
    ) {
      return { kind: "unknown" };
    }
    return {
      kind: "ok",
      view: view as unknown as PromptView,
      summary: body.summary,
      previousBody: body.previousBody,
      corrections: body.corrections,
      usage,
    };
  }
  return {
    kind: "failed",
    error: errorWord(body, SUGGEST_ERRORS) ?? "failed",
    usage,
  };
}
