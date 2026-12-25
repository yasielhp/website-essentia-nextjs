import { describe, expect, test } from "bun:test";
import {
  codeIsLocked,
  discountLabel,
  filterCoupons,
  scopeLabel,
  usesLabel,
  validityState,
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

describe("whether the dates say a coupon does not work now", () => {
  const now = new Date("2026-12-10T12:00:00.000Z");
  const state = (startsAt: string | null, endsAt: string | null) =>
    validityState({ startsAt, endsAt }, now);

  test("no dates, or a window that is open now, is nothing", () => {
    expect(state(null, null)).toBeNull();
    expect(
      state("2026-12-01T00:00:00.000Z", "2026-12-31T23:59:59.999Z"),
    ).toBeNull();
    expect(state(null, "2026-12-31T23:59:59.999Z")).toBeNull();
    expect(state("2026-12-01T00:00:00.000Z", null)).toBeNull();
  });

  test("a start that has not come is 'not started'", () => {
    expect(state("2027-01-01T00:00:00.000Z", null)).toBe("not_started");
    expect(state("2027-01-01T00:00:00.000Z", "2027-02-01T00:00:00.000Z")).toBe(
      "not_started",
    );
  });

  test("an end that has passed is 'expired'", () => {
    expect(state(null, "2026-12-09T23:59:59.999Z")).toBe("expired");
    expect(state("2026-01-01T00:00:00.000Z", "2026-06-30T23:59:59.999Z")).toBe(
      "expired",
    );
  });

  test("both ends are inclusive, as the judge's are: at the very last millisecond it still works, one later it does not", () => {
    const end = "2026-12-10T12:00:00.000Z";
    expect(
      validityState({ startsAt: null, endsAt: end }, new Date(end)),
    ).toBeNull();
    expect(
      validityState(
        { startsAt: null, endsAt: end },
        new Date(Date.parse(end) + 1),
      ),
    ).toBe("expired");
    const start = "2026-12-10T12:00:00.000Z";
    expect(
      validityState({ startsAt: start, endsAt: null }, new Date(start)),
    ).toBeNull();
    expect(
      validityState(
        { startsAt: start, endsAt: null },
        new Date(Date.parse(start) - 1),
      ),
    ).toBe("not_started");
  });

  test("a date that cannot be read is never 'live', as in the judge", () => {
    expect(state("not a date", null)).toBe("not_started");
    expect(state(null, "not a date")).toBe("expired");
  });

  test("an end day typed in Canary time and written as its last millisecond is expired only once that day is over", () => {
    // 2026-12-09 in the Canaries ends at 23:59:59.999 (UTC in winter).
    expect(state(null, "2026-12-09T23:59:59.999Z")).toBe("expired");
    expect(state(null, "2026-12-10T23:59:59.999Z")).toBeNull();
  });
});

describe("the filters of the list", () => {
  const now = new Date("2026-12-25T12:00:00Z");
  const row = (
    id: string,
    active: boolean,
    startsAt: string | null,
    endsAt: string | null,
    eligibilityKey: "everyone" | "newsletter",
  ) => ({ id, active, startsAt, endsAt, eligibilityKey });
  const rows = [
    row("live", true, null, "2026-12-31T00:00:00Z", "newsletter"),
    row("off", false, null, null, "everyone"),
    row("later", true, "2027-01-01T00:00:00Z", null, "newsletter"),
    row("over", true, null, "2026-12-01T00:00:00Z", "everyone"),
  ];
  const ids = (filters: Parameters<typeof filterCoupons>[1]) =>
    filterCoupons(rows, filters, now).map(({ id }) => id);

  test("none in use, or an empty one, leaves them all", () => {
    expect(ids({})).toEqual(["live", "off", "later", "over"]);
    expect(ids({ state: "", dates: "", who: "" })).toHaveLength(4);
  });

  test("by its switch, its dates and who may use it, and by all at once", () => {
    expect(ids({ state: "off" })).toEqual(["off"]);
    expect(ids({ dates: "live" })).toEqual(["live", "off"]);
    expect(ids({ dates: "not_started" })).toEqual(["later"]);
    expect(ids({ dates: "expired" })).toEqual(["over"]);
    expect(ids({ who: "newsletter" })).toEqual(["live", "later"]);
    expect(ids({ state: "on", dates: "live", who: "newsletter" })).toEqual([
      "live",
    ]);
    expect(ids({ state: "off", who: "newsletter" })).toEqual([]);
  });
});
