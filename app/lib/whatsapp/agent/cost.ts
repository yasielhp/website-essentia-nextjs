import type { ModelAttempt, TokenUsage } from "./types";

/**
 * What a call to the model costs, in CENTS, from the tokens it reports.
 *
 * Four lines are priced apart because the API bills them apart: the input that
 * was neither read from nor written to the cache, the cache READS, the cache
 * WRITES (the 5-minute entry, 1.25 times the input price: it is the only TTL
 * the agent asks for) and the output (thinking included). Fractions of a cent
 * are KEPT: a turn costs 1 to 3 cents, and the daily spend cap that sums them
 * must not round each turn to nothing.
 *
 * The prices are per million tokens, in dollars, from Anthropic's list on
 * 2026-12-06. A change of price is a change HERE. A model that is not in the
 * table is priced at the top of it, line by line, and flagged (`known: false`),
 * never at zero: a spend cap that read an unknown model as free would not cap
 * anything.
 *
 * The result is cents of a US dollar, not of a euro: it is the order of
 * magnitude the cap and the screen need, not an invoice.
 *
 * Pure.
 */

export type ModelPrice = {
  /** $ per million input tokens that are neither cache reads nor writes. */
  input: number;
  output: number;
  cacheRead: number;
  /** The 5-minute cache write. */
  cacheWrite: number;
};

export const MODEL_PRICES: Readonly<Record<string, ModelPrice>> = {
  // The default: $4 / $20, cache reads $0.20 (0.05x), writes 1.25x.
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  // The cheaper candidates the owner may move to after measuring (the plan).
  "claude-sonnet-5-5": {
    input: 2,
    output: 10,
    cacheRead: 0.1,
    cacheWrite: 2.5,
  },
  // Cache lines DERIVED (0.1x and 1.25x of the input price): check them
  // before moving the agent here. Prices are for prompts up to 100K tokens.
  "claude-haiku-5-5": {
    input: 0.1,
    output: 0.5,
    cacheRead: 0.01,
    cacheWrite: 0.125,
  },
  // What a refusal may fall back to (`fallbacks: "default"` runs on these).
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
};

/** Every line at the highest price of the table: what an unknown model costs. */
const TOP_PRICE: ModelPrice = Object.values(MODEL_PRICES).reduce(
  (top, price) => ({
    input: Math.max(top.input, price.input),
    output: Math.max(top.output, price.output),
    cacheRead: Math.max(top.cacheRead, price.cacheRead),
    cacheWrite: Math.max(top.cacheWrite, price.cacheWrite),
  }),
  { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
);

/** Whether the table has a price for this model id. */
export function isPricedModel(model: string): boolean {
  return Object.hasOwn(MODEL_PRICES, model);
}

export function priceOf(model: string): { price: ModelPrice; known: boolean } {
  if (isPricedModel(model)) return { price: MODEL_PRICES[model]!, known: true };
  return { price: TOP_PRICE, known: false };
}

export const emptyUsage = (): TokenUsage => ({
  inputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 0,
});

export function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
    outputTokens: a.outputTokens + b.outputTokens,
  };
}

/** A count from outside, made safe: a whole, non-negative number. */
const tokens = (n: number): number =>
  Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;

/** The cost of one attempt, in cents (fractional). */
export function costCents(
  model: string,
  usage: TokenUsage,
): { cents: number; known: boolean } {
  const { price, known } = priceOf(model);
  const dollars =
    (tokens(usage.inputTokens) * price.input +
      tokens(usage.cacheReadTokens) * price.cacheRead +
      tokens(usage.cacheWriteTokens) * price.cacheWrite +
      tokens(usage.outputTokens) * price.output) /
    1_000_000;
  return { cents: dollars * 100, known };
}

/**
 * The cost of a response: the sum of every attempt it took, each at its own
 * model's price (a request that fell back is billed on two models).
 */
export function attemptsCost(attempts: readonly ModelAttempt[]): {
  cents: number;
  known: boolean;
  usage: TokenUsage;
} {
  let cents = 0;
  let known = true;
  let usage = emptyUsage();
  for (const attempt of attempts) {
    const cost = costCents(attempt.model, attempt.usage);
    cents += cost.cents;
    known = known && cost.known;
    usage = addUsage(usage, attempt.usage);
  }
  return { cents, known, usage };
}
