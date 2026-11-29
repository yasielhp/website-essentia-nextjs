import { describe, expect, test } from "bun:test";
import { standingOf } from "./standing";

/**
 * What the pill of a coupon's page says of the coupon as saved: off, on, or on
 * but unable to work now, and why. The rules are the promotional window's
 * judgement (`couponWarningOf`), so the page says "expired" exactly when the
 * checkout would refuse the coupon for it.
 */

const NOW = new Date("2026-12-10T12:00:00.000Z");
const saved = (over: Record<string, unknown> = {}) => ({
  active: true,
  originalStartsAt: null as string | null,
  originalEndsAt: null as string | null,
  maxRedemptions: "",
  ...over,
});

describe("a coupon that is switched off", () => {
  test("is off, whatever its dates and uses", () => {
    expect(standingOf(saved({ active: false }), 0, NOW)).toEqual({
      kind: "off",
    });
    expect(
      standingOf(
        saved({ active: false, originalEndsAt: "2020-01-01T00:00:00.000Z" }),
        0,
        NOW,
      ),
    ).toEqual({ kind: "off" });
  });
});

describe("a coupon that is on", () => {
  test("and works: on", () => {
    expect(standingOf(saved(), 3, NOW)).toEqual({ kind: "on" });
    expect(
      standingOf(
        saved({
          originalStartsAt: "2026-12-01T00:00:00.000Z",
          originalEndsAt: "2026-12-31T23:59:59.999Z",
          maxRedemptions: "50",
        }),
        3,
        NOW,
      ),
    ).toEqual({ kind: "on" });
  });

  test("whose end has passed: blocked, expired", () => {
    expect(
      standingOf(saved({ originalEndsAt: "2026-12-09T23:59:59.999Z" }), 0, NOW),
    ).toEqual({ kind: "blocked", reason: "expired" });
  });

  test("whose start has not come: blocked, not started", () => {
    expect(
      standingOf(
        saved({ originalStartsAt: "2027-01-01T00:00:00.000Z" }),
        0,
        NOW,
      ),
    ).toEqual({ kind: "blocked", reason: "not_started" });
  });

  test("with every use taken: blocked, exhausted", () => {
    expect(standingOf(saved({ maxRedemptions: "5" }), 5, NOW)).toEqual({
      kind: "blocked",
      reason: "exhausted",
    });
    expect(standingOf(saved({ maxRedemptions: "5" }), 7, NOW)).toEqual({
      kind: "blocked",
      reason: "exhausted",
    });
    expect(standingOf(saved({ maxRedemptions: "5" }), 4, NOW)).toEqual({
      kind: "on",
    });
  });

  test("no limit is never exhausted", () => {
    expect(standingOf(saved({ maxRedemptions: "" }), 9999, NOW)).toEqual({
      kind: "on",
    });
  });

  test("a date reason comes before the uses", () => {
    expect(
      standingOf(
        saved({
          originalEndsAt: "2026-12-09T23:59:59.999Z",
          maxRedemptions: "1",
        }),
        1,
        NOW,
      ),
    ).toEqual({ kind: "blocked", reason: "expired" });
  });
});
