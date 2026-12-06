import { describe, expect, test } from "bun:test";
import {
  addUsage,
  attemptsCost,
  costCents,
  emptyUsage,
  isPricedModel,
  MODEL_PRICES,
  priceOf,
} from "./cost";
import type { TokenUsage } from "./types";

const usage = (over: Partial<TokenUsage> = {}): TokenUsage => ({
  ...emptyUsage(),
  ...over,
});

describe("what a call costs", () => {
  test("the four lines are priced apart (Claude Opus 5.5: 4 / 20 / 0.20 / 5 dollars per million)", () => {
    expect(
      costCents("claude-opus-5-5", usage({ inputTokens: 1_000_000 })),
    ).toEqual({
      cents: 400,
      known: true,
    });
    expect(
      costCents("claude-opus-5-5", usage({ outputTokens: 1_000_000 })).cents,
    ).toBeCloseTo(2000, 6);
    expect(
      costCents("claude-opus-5-5", usage({ cacheReadTokens: 1_000_000 })).cents,
    ).toBeCloseTo(20, 6);
    expect(
      costCents("claude-opus-5-5", usage({ cacheWriteTokens: 1_000_000 }))
        .cents,
    ).toBeCloseTo(500, 6);
  });

  test("a typical turn is a cent or two and keeps its fractions", () => {
    // 600 uncached, 4000 read, 0 written, 150 out.
    const cost = costCents(
      "claude-opus-5-5",
      usage({ inputTokens: 600, cacheReadTokens: 4000, outputTokens: 150 }),
    );
    // (600*4 + 4000*0.2 + 150*20) / 1e6 dollars = 0.0062 $ = 0.62 cents
    expect(cost.cents).toBeCloseTo(0.62, 6);
    expect(cost.cents).toBeLessThan(3);
    expect(Number.isInteger(cost.cents)).toBe(false);
  });

  test("the cache write is 1.25 times the input price on every priced model", () => {
    for (const [model, price] of Object.entries(MODEL_PRICES)) {
      expect(price.cacheWrite).toBeCloseTo(price.input * 1.25, 6);
      expect(price.cacheRead).toBeLessThan(price.input);
      expect(isPricedModel(model)).toBe(true);
    }
  });

  test("the cheaper models cost less than the default", () => {
    const turn = usage({ inputTokens: 1000, outputTokens: 500 });
    const opus = costCents("claude-opus-5-5", turn).cents;
    expect(costCents("claude-sonnet-5-5", turn).cents).toBeLessThan(opus);
    expect(costCents("claude-haiku-5-5", turn).cents).toBeLessThan(
      costCents("claude-sonnet-5-5", turn).cents,
    );
  });

  test("an unknown model is priced at the top of the table and flagged, never at zero", () => {
    const turn = usage({
      inputTokens: 100_000,
      cacheReadTokens: 100_000,
      cacheWriteTokens: 100_000,
      outputTokens: 100_000,
    });
    const unknown = costCents("claude-from-the-future", turn);
    expect(unknown.known).toBe(false);
    expect(unknown.cents).toBeGreaterThan(0);
    for (const model of Object.keys(MODEL_PRICES)) {
      expect(unknown.cents).toBeGreaterThanOrEqual(
        costCents(model, turn).cents,
      );
    }
    expect(priceOf("claude-from-the-future").known).toBe(false);
  });

  test("a number that is not a count costs nothing, not NaN", () => {
    const cost = costCents(
      "claude-opus-5-5",
      usage({
        inputTokens: Number.NaN,
        outputTokens: -5,
        cacheReadTokens: 2.9,
      }),
    );
    expect(Number.isNaN(cost.cents)).toBe(false);
    // Only the 2 whole cache-read tokens count.
    expect(cost.cents).toBeCloseTo((2 * 0.2) / 10_000, 9);
  });
});

describe("a request that fell back runs on two models", () => {
  test("each attempt is priced at its own model and the usages add up", () => {
    const declined = usage({ inputTokens: 5000, outputTokens: 10 });
    const served = usage({ inputTokens: 5000, outputTokens: 200 });
    const sum = attemptsCost([
      { model: "claude-opus-5-5", usage: declined },
      { model: "claude-opus-5", usage: served },
    ]);
    expect(sum.cents).toBeCloseTo(
      costCents("claude-opus-5-5", declined).cents +
        costCents("claude-opus-5", served).cents,
      9,
    );
    expect(sum.known).toBe(true);
    expect(sum.usage).toEqual(addUsage(declined, served));
  });

  test("one unknown attempt flags the whole call", () => {
    const sum = attemptsCost([
      { model: "claude-opus-5-5", usage: usage({ outputTokens: 10 }) },
      { model: "mystery", usage: usage({ outputTokens: 10 }) },
    ]);
    expect(sum.known).toBe(false);
  });

  test("no attempts cost nothing", () => {
    expect(attemptsCost([])).toEqual({
      cents: 0,
      known: true,
      usage: emptyUsage(),
    });
  });
});
