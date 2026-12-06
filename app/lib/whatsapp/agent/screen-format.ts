import type { TokenUsage, TurnTrace } from "./types";

/**
 * How the agent's screens say a figure, a long text and what a turn did.
 * PURE and client-safe (the screens import it): no database, no model, no
 * server module. Everything the screens draw from the model or from a client
 * is drawn as TEXT; nothing here makes HTML.
 */

export type ScreenLocale = "es" | "en";

/**
 * Fractional cents of a US dollar as money. A turn costs 1 to 3 cents, so
 * under a dollar three decimals are kept (a figure that rounds to nothing says
 * nothing); from a dollar up, two.
 */
export function formatUsd(cents: number, locale: ScreenLocale): string {
  const value = Number.isFinite(cents) && cents > 0 ? cents / 100 : 0;
  return new Intl.NumberFormat(locale === "es" ? "es-ES" : "en-GB", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: value >= 1 || value === 0 ? 2 : 3,
    maximumFractionDigits: value >= 1 ? 2 : 3,
  }).format(value);
}

/** At most `max` characters (code points), with an ellipsis when cut. */
export function clip(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join("")}…`;
}

/** A date and time in the Canaries' wall clock, as the dashboard shows them. */
export function formatStamp(iso: string, locale: ScreenLocale): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return new Intl.DateTimeFormat(locale === "es" ? "es-ES" : "en-GB", {
    timeZone: "Atlantic/Canary",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(at);
}

/** The longest a tool's input or result is drawn before it is cut. */
export const TRACE_TEXT_MAX = 4000;

/** What the «Qué ha hecho» panel shows of one tool call. */
export type ToolCallView = {
  id: string;
  name: string;
  /** What the model asked for, as indented JSON text. */
  inputText: string;
  /** What the tool answered, as text (cut when long). */
  resultText: string;
  truncated: boolean;
  isError: boolean;
  latencyMs: number;
};

export type TraceView = {
  model: string;
  /** The reply was written by a fallback model in place of the first. */
  fellBack: boolean;
  tools: ToolCallView[];
  tokens: TokenUsage;
  costCents: number;
  /** False when the model had no price in the table (priced at the top). */
  priceKnown: boolean;
  latencyMs: number;
  /** The reason the agent gave for handing over, when it would have. */
  handoffReason: string | null;
  iterations: number;
};

function jsonText(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? "";
  } catch {
    return "";
  }
}

const number = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;

/**
 * The view of a trace, tolerant: a trace comes from a stored conversation, and
 * a screen that cannot read a field says nothing about it instead of failing.
 */
export function describeTrace(trace: TurnTrace): TraceView {
  const calls = Array.isArray(trace?.toolCalls) ? trace.toolCalls : [];
  const usage = (trace?.usage ?? {}) as Partial<TokenUsage>;
  return {
    model: typeof trace?.model === "string" ? trace.model : "",
    fellBack: trace?.fellBack === true,
    tools: calls.map((call, i) => {
      const result = typeof call?.result === "string" ? call.result : "";
      return {
        id: typeof call?.id === "string" ? call.id : `call-${i}`,
        name: typeof call?.name === "string" ? call.name : "",
        inputText: jsonText(call?.input),
        resultText: clip(result, TRACE_TEXT_MAX),
        truncated: Array.from(result).length > TRACE_TEXT_MAX,
        isError: call?.isError === true,
        latencyMs: number(call?.latencyMs),
      };
    }),
    tokens: {
      inputTokens: number(usage.inputTokens),
      cacheReadTokens: number(usage.cacheReadTokens),
      cacheWriteTokens: number(usage.cacheWriteTokens),
      outputTokens: number(usage.outputTokens),
    },
    costCents: number(trace?.costCents),
    priceKnown: trace?.priceKnown !== false,
    latencyMs: number(trace?.latencyMs),
    handoffReason:
      typeof trace?.wouldHandOff?.reason === "string"
        ? trace.wouldHandOff.reason
        : null,
    iterations: Array.isArray(trace?.iterations) ? trace.iterations.length : 0,
  };
}
