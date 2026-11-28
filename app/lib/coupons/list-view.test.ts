import { describe, expect, test } from "bun:test";
import {
  codeIsLocked,
  discountLabel,
  scopeLabel,
  usesLabel,
  readFailureKind,
  validityLabel,
} from "./list-view";
import type { CouponUse } from "./read";

describe("the discount, the scope, the uses and the dates of a row", () => {
  test("a percent stays a percent and a fixed amount stays cents", () => {
    expect(
      discountLabel({ discountType: "percent", discountValue: 10 }),
    ).toEqual({
      kind: "percent",
      value: 10,
    });
    expect(
      discountLabel({ discountType: "fixed", discountValue: 700 }),
    ).toEqual({
      kind: "fixed",
      cents: 700,
    });
  });

  test("everything, or so many services and treatments", () => {
    expect(scopeLabel({ serviceIds: [], tierIds: [] })).toEqual({
      kind: "everything",
    });
    expect(
      scopeLabel({ serviceIds: ["a", "b"], tierIds: ["x", "y", "z"] }),
    ).toEqual({
      kind: "some",
      services: 2,
      tiers: 3,
    });
    expect(scopeLabel({ serviceIds: [], tierIds: ["x"] })).toEqual({
      kind: "some",
      services: 0,
      tiers: 1,
    });
  });

  test("uses: '12 of 50', just '12' with no limit, and what is left is never negative", () => {
    expect(usesLabel({ uses: 12, maxRedemptions: 50, usesLeft: 38 })).toEqual({
      used: 12,
      limit: 50,
      left: 38,
    });
    expect(
      usesLabel({ uses: 12, maxRedemptions: null, usesLeft: null }),
    ).toEqual({
      used: 12,
      limit: null,
      left: null,
    });
    // A booking that came back to life can leave a coupon one over its limit.
    expect(usesLabel({ uses: 51, maxRedemptions: 50, usesLeft: -1 }).left).toBe(
      0,
    );
    expect(usesLabel({ uses: 51, maxRedemptions: 50, usesLeft: 0 }).left).toBe(
      0,
    );
  });

  test("the dates are Canary days, open on a side with none", () => {
    expect(validityLabel({ startsAt: null, endsAt: null })).toEqual({
      from: null,
      to: null,
    });
    expect(
      validityLabel({
        startsAt: "2026-07-14T23:00:00.000Z",
        endsAt: "2026-12-31T23:59:59.999Z",
      }),
    ).toEqual({ from: "2026-07-15", to: "2026-12-31" });
    expect(
      validityLabel({ startsAt: null, endsAt: "2026-12-31T23:59:59.999Z" }),
    ).toEqual({
      from: null,
      to: "2026-12-31",
    });
  });
});

const use = (extra: Partial<CouponUse> = {}): CouponUse => ({
  id: "u1",
  bookingId: "b1",
  email: "a@b.com",
  code: "X",
  listCents: 8000,
  discountCents: 800,
  finalCents: 7200,
  createdAt: "2026-11-29T10:00:00.000Z",
  bookingStatus: "confirmed",
  live: true,
  ...extra,
});

describe("what a failed read means for the screen", () => {
  test("a table too long for one read is not worth retrying; everything else can pass", () => {
    expect(readFailureKind("too_large")).toBe("too_large");
    for (const error of ["failed", "timeout", "forbidden", "invalid"]) {
      expect(readFailureKind(error)).toBe("retry");
    }
  });
});

describe("whether the code is locked", () => {
  test("any use locks it, a cancelled booking's included: that is the server's rule", () => {
    expect(
      codeIsLocked({ uses: 0 }, [
        use({ live: false, bookingStatus: "cancelled" }),
      ]),
    ).toBe(true);
    expect(codeIsLocked({ uses: 3 }, [])).toBe(true);
  });

  test("an unused coupon is not locked, and neither is one whose uses could not be read (the save decides)", () => {
    expect(codeIsLocked({ uses: 0 }, [])).toBe(false);
    expect(codeIsLocked({ uses: 0 }, null)).toBe(false);
    expect(codeIsLocked(null, null)).toBe(false);
  });
});
