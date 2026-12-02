import { describe, expect, test } from "bun:test";
import { fullPaymentCharge } from "@/lib/payments/amounts";
import {
  appliesToTier,
  bestCharge,
  COUPON_CODE_PATTERN,
  couponDiscountCents,
  eurosToCents,
  isCouponLive,
  MIN_CHARGE_CENTS,
  normalizeCouponCode,
  publicReasonOf,
} from "./rules";
import type { CouponRejection, PublicCouponReason } from "./types";

const percent = (value: number) =>
  ({ discount_type: "percent", discount_value: value }) as const;
const fixed = (cents: number) =>
  ({ discount_type: "fixed", discount_value: cents }) as const;

/** What the checkout charges today, in cents, from the euro function. */
const checkoutCents = (listCents: number, onlinePercent: number) =>
  Math.round(
    fullPaymentCharge(listCents / 100, {
      fullPaymentDiscountPercent: onlinePercent,
    }).chargeEur * 100,
  );

describe("normalizeCouponCode", () => {
  test("trims and upper-cases what was typed", () => {
    expect(normalizeCouponCode("bienvenida10")).toBe("BIENVENIDA10");
    expect(normalizeCouponCode("  Bienvenida10 \n")).toBe("BIENVENIDA10");
    expect(normalizeCouponCode("spring_2026-a")).toBe("SPRING_2026-A");
  });

  test("the length runs from 3 to 32, both ends included", () => {
    expect(normalizeCouponCode("ab")).toBeNull();
    expect(normalizeCouponCode("abc")).toBe("ABC");
    expect(normalizeCouponCode("a".repeat(32))).toBe("A".repeat(32));
    expect(normalizeCouponCode("a".repeat(33))).toBeNull();
    expect(normalizeCouponCode("")).toBeNull();
    expect(normalizeCouponCode("   ")).toBeNull();
  });

  test("a space inside is refused, not collapsed: a code is one word", () => {
    expect(normalizeCouponCode("BIEN VENIDA")).toBeNull();
    expect(normalizeCouponCode("BIEN\tVENIDA")).toBeNull();
  });

  test("anything outside letters, digits, _ and - is refused", () => {
    for (const bad of [
      "BIENVENIDA!",
      "DESCUENTO.10",
      "A/B/C",
      "CAFÉ10",
      "ñandú",
      "AB​C",
      "ABC%20",
      "<b>ABC</b>",
    ]) {
      expect(normalizeCouponCode(bad)).toBeNull();
    }
  });

  test("letters that upper-case into ASCII are not folded into a code", () => {
    // `toUpperCase` turns "ß" into "SS", the dotless "ı" into "I" and the long
    // "ſ" into "S": each would spell a code the visitor did not type. Only the
    // long "ſ" proves the pattern has no `u` flag: under `/iu` it reads as an
    // "s", passes the first check and `toUpperCase` makes it an ASCII "S"
    // (checked: with the flag this returns "SALE"). The Kelvin sign (U+212A)
    // is left alone by `toUpperCase`, so it is kept out by the last check, of
    // the stored shape on the upper-cased text, even if a flag let it past the
    // first.
    expect(normalizeCouponCode("STRAßE")).toBeNull();
    expect(normalizeCouponCode("straße")).toBeNull();
    expect(normalizeCouponCode("ıd1")).toBeNull();
    expect(normalizeCouponCode("ſale")).toBeNull();
    // Written by code point: the sign looks exactly like an ASCII "K".
    const kelvin = String.fromCodePoint(0x212a);
    expect(normalizeCouponCode(`${kelvin}ids`)).toBeNull();
    expect(normalizeCouponCode(`bo${kelvin}`)).toBeNull();
  });

  test("anything that is not a string is null and never throws", () => {
    for (const raw of [
      undefined,
      null,
      123,
      NaN,
      true,
      {},
      [],
      ["ABC"],
      () => "ABC",
      Symbol("ABC"),
      { toString: () => "ABC" },
    ]) {
      expect(normalizeCouponCode(raw)).toBeNull();
    }
  });

  test("what it returns always matches the stored shape", () => {
    for (const raw of ["abc", " a-b_c ", "X".repeat(32), "z9z"]) {
      expect(normalizeCouponCode(raw)).toMatch(COUPON_CODE_PATTERN);
    }
  });

  test("it is idempotent", () => {
    const once = normalizeCouponCode(" promo-10 ");
    expect(normalizeCouponCode(once)).toBe(once);
  });
});

describe("isCouponLive", () => {
  const START = "2026-12-01T10:00:00.000Z";
  const END = "2026-12-31T22:59:59.000Z";
  const row = (over: Partial<Parameters<typeof isCouponLive>[0]> = {}) => ({
    active: true,
    starts_at: START as string | null,
    ends_at: END as string | null,
    ...over,
  });
  const at = (iso: string) => new Date(iso);

  test("a switched-off coupon is never live", () => {
    expect(
      isCouponLive(
        row({ active: false, starts_at: null, ends_at: null }),
        at(START),
      ),
    ).toBe(false);
  });

  test("only a real true switches it on", () => {
    for (const active of ["true", 1, null, undefined]) {
      expect(
        isCouponLive(
          row({ active: active as never, starts_at: null, ends_at: null }),
          at(START),
        ),
      ).toBe(false);
    }
  });

  test("no dates at all is open on both sides", () => {
    expect(
      isCouponLive(
        row({ starts_at: null, ends_at: null }),
        at("2020-01-01T00:00:00Z"),
      ),
    ).toBe(true);
    expect(
      isCouponLive(
        row({ starts_at: null, ends_at: null }),
        at("2099-01-01T00:00:00Z"),
      ),
    ).toBe(true);
  });

  test("the start is inclusive, to the millisecond", () => {
    expect(isCouponLive(row(), at("2026-12-01T09:59:59.999Z"))).toBe(false);
    expect(isCouponLive(row(), at(START))).toBe(true);
    expect(isCouponLive(row(), at("2026-12-01T10:00:00.001Z"))).toBe(true);
  });

  test("the end is inclusive of its own instant and not a millisecond more", () => {
    expect(isCouponLive(row(), at("2026-12-31T22:59:58.999Z"))).toBe(true);
    expect(isCouponLive(row(), at(END))).toBe(true);
    expect(isCouponLive(row(), at("2026-12-31T22:59:59.001Z"))).toBe(false);
  });

  test("one side open: only the other counts", () => {
    expect(
      isCouponLive(row({ starts_at: null }), at("2000-01-01T00:00:00Z")),
    ).toBe(true);
    expect(
      isCouponLive(row({ starts_at: null }), at("2027-01-01T00:00:00Z")),
    ).toBe(false);
    expect(
      isCouponLive(row({ ends_at: null }), at("2000-01-01T00:00:00Z")),
    ).toBe(false);
    expect(
      isCouponLive(row({ ends_at: null }), at("2099-01-01T00:00:00Z")),
    ).toBe(true);
  });

  test("an offset is an instant: +01:00 midnight is 23:00 the day before in UTC", () => {
    const c = row({ starts_at: "2026-12-01T00:00:00+01:00", ends_at: null });
    expect(isCouponLive(c, at("2026-11-30T22:59:59.999Z"))).toBe(false);
    expect(isCouponLive(c, at("2026-11-30T23:00:00.000Z"))).toBe(true);
  });

  test("a date that cannot be read is NOT live, never open", () => {
    expect(isCouponLive(row({ starts_at: "tomorrow" }), at(END))).toBe(false);
    expect(isCouponLive(row({ ends_at: "later" }), at(START))).toBe(false);
    expect(isCouponLive(row({ ends_at: "" }), at(START))).toBe(false);
    expect(
      isCouponLive(row({ ends_at: 1798761599000 as never }), at(START)),
    ).toBe(false);
  });

  test("Date.parse is lenient, so a bound must look like an ISO-8601 instant or it is not live", () => {
    // `Date.parse("1")` is 2001 and `Date.parse("2026")` is a year: neither may
    // be what opens or closes a coupon. Tried on each side, with a `now` that
    // would be inside any sensible reading.
    for (const bad of [
      "1",
      "2026",
      "garbage",
      "12/31/2026",
      "Dec 31 2026",
      "2026-12",
      "2026-12-01T10:00:00", // a time with no zone would be read in the server's
      "2026-12-01T10",
      "2026-12-01 10:00:00+00:00",
      "2026-12-01T10:00:00+0000",
      " 2026-12-01T10:00:00Z",
      "20261201T100000Z",
      "2026-13-01T00:00:00Z", // shaped like a date, but there is no month 13
    ]) {
      expect(
        isCouponLive(
          row({ starts_at: bad, ends_at: null }),
          at("2027-06-01T00:00:00Z"),
        ),
      ).toBe(false);
      expect(
        isCouponLive(
          row({ starts_at: null, ends_at: bad }),
          at("2000-01-01T00:00:00Z"),
        ),
      ).toBe(false);
    }
  });

  test("the forms a timestamptz comes back in are read", () => {
    for (const iso of [
      "2026-12-01T10:00:00Z",
      "2026-12-01T10:00:00.000Z",
      "2026-12-01T10:00:00.123456+00:00",
      "2026-12-01T11:00:00+01:00",
      "2026-12-01T10:00Z",
    ]) {
      const c = row({ starts_at: iso, ends_at: null });
      expect(isCouponLive(c, at("2026-12-01T09:59:59Z"))).toBe(false);
      expect(isCouponLive(c, at("2026-12-01T10:00:01Z"))).toBe(true);
    }
  });

  test("a bare date is that day's midnight in UTC", () => {
    const c = row({ starts_at: "2026-12-01", ends_at: null });
    expect(isCouponLive(c, at("2026-11-30T23:59:59.999Z"))).toBe(false);
    expect(isCouponLive(c, at("2026-12-01T00:00:00.000Z"))).toBe(true);
  });

  test("a `now` that is not a date is not live", () => {
    expect(isCouponLive(row(), new Date("nope"))).toBe(false);
    expect(isCouponLive(row(), Date.parse(START) as never)).toBe(false);
    expect(isCouponLive(row(), undefined as never)).toBe(false);
  });

  test("a missing row does not throw", () => {
    expect(isCouponLive(null as never, at(START))).toBe(false);
  });
});

describe("eurosToCents", () => {
  test("a price in euros, to the cent", () => {
    expect(eurosToCents(19.99)).toBe(1999);
    expect(eurosToCents(70.1)).toBe(7010);
    expect(eurosToCents(0.01)).toBe(1);
    expect(eurosToCents(0)).toBe(0);
    expect(eurosToCents(1234.5)).toBe(123450);
  });

  test("float noise does not reach the cents", () => {
    // The reason it exists: a bare `price * 100` is not a whole number here.
    expect(4.35 * 100).not.toBe(435);
    expect(eurosToCents(4.35)).toBe(435);
    expect(8.2 * 100).not.toBe(820);
    expect(eurosToCents(8.2)).toBe(820);
    expect(eurosToCents(0.1 + 0.2)).toBe(30);
    expect(eurosToCents(0.07)).toBe(7);
  });

  test("every price in cents survives the trip through euros", () => {
    for (let cents = 0; cents <= 100000; cents++) {
      expect(eurosToCents(cents / 100)).toBe(cents);
    }
  });

  test("it is the conversion fullPaymentCharge itself starts from", () => {
    // With no discount the charge is the converted price, so the two agree.
    for (let cents = 1; cents <= 30000; cents += 7) {
      const eur = cents / 100;
      expect(
        Math.round(
          fullPaymentCharge(eur, { fullPaymentDiscountPercent: 0 }).chargeEur *
            100,
        ),
      ).toBe(eurosToCents(eur));
    }
  });

  test("what is not a number is NaN, which bestCharge refuses as a price", () => {
    for (const bad of ["19.99", null, undefined, {}, [], true]) {
      const cents = eurosToCents(bad as never);
      expect(Number.isNaN(cents)).toBe(true);
      expect(
        bestCharge({
          listCents: cents,
          onlineDiscountPercent: 0,
          coupon: percent(10),
        }).chargeCents,
      ).toBe(0);
    }
    expect(Number.isNaN(eurosToCents(NaN))).toBe(true);
  });
});

describe("appliesToTier", () => {
  const target = { serviceId: "manual-therapies", tierId: "tier-1" };
  const scope = (service_ids: string[], tier_ids: string[]) => ({
    service_ids,
    tier_ids,
  });

  test("both lists empty means everything", () => {
    expect(appliesToTier(scope([], []), target)).toBe(true);
    expect(
      appliesToTier(scope([], []), { serviceId: null, tierId: null }),
    ).toBe(true);
  });

  test("a service covers all of its session types", () => {
    expect(appliesToTier(scope(["manual-therapies"], []), target)).toBe(true);
    expect(
      appliesToTier(scope(["manual-therapies"], []), {
        ...target,
        tierId: "tier-9",
      }),
    ).toBe(true);
    expect(appliesToTier(scope(["facial-therapies"], []), target)).toBe(false);
  });

  test("a session type covers only itself", () => {
    expect(appliesToTier(scope([], ["tier-1"]), target)).toBe(true);
    expect(appliesToTier(scope([], ["tier-2"]), target)).toBe(false);
    // The same service, another session type of it: not covered.
    expect(
      appliesToTier(scope([], ["tier-2"]), { ...target, tierId: "tier-3" }),
    ).toBe(false);
  });

  test("the two lists add up: the tier OR the service", () => {
    const both = scope(["facial-therapies"], ["tier-1"]);
    expect(appliesToTier(both, target)).toBe(true); // the tier, not the service
    expect(
      appliesToTier(both, { serviceId: "facial-therapies", tierId: "x" }),
    ).toBe(true); // the service, not the tier
    expect(appliesToTier(both, { serviceId: "other", tierId: "y" })).toBe(
      false,
    );
  });

  test("a restricted coupon covers nothing when the treatment has no ids", () => {
    expect(
      appliesToTier(scope(["manual-therapies"], ["tier-1"]), {
        serviceId: null,
        tierId: undefined,
      }),
    ).toBe(false);
  });

  test("a list that is not a list covers nothing: it never falls into 'empty means all'", () => {
    for (const bad of [null, undefined, "tier-1", {}, 0]) {
      expect(
        appliesToTier({ service_ids: bad as never, tier_ids: [] }, target),
      ).toBe(false);
      expect(
        appliesToTier({ service_ids: [], tier_ids: bad as never }, target),
      ).toBe(false);
    }
    expect(appliesToTier(null as never, target)).toBe(false);
  });
});

describe("couponDiscountCents: percent", () => {
  test("a round price", () => {
    expect(couponDiscountCents(percent(10), 7000)).toBe(700);
    expect(couponDiscountCents(percent(50), 7000)).toBe(3500);
  });

  test("at awkward prices the discount is list minus the rounded final, as fullPaymentCharge rounds", () => {
    // 33,33 € at 10 %: 29,997 -> 30,00 €, so 3,33 € off.
    expect(couponDiscountCents(percent(10), 3333)).toBe(333);
    // 33,33 € at 50 %: the half cent goes up on what is LEFT (16,67 €), so the
    // discount is 16,66 €; rounding the discount itself would give 16,67 €.
    expect(couponDiscountCents(percent(50), 3333)).toBe(1666);
    // 10,50 € at 5 %: 9,975 is read as 9,98 € left, 0,52 € off (not 0,53).
    expect(couponDiscountCents(percent(5), 1050)).toBe(52);
    expect(couponDiscountCents(percent(15), 3333)).toBe(500);
  });

  test("it is exactly what the online discount of the same percent takes off", () => {
    for (let list = 100; list <= 5000; list++) {
      for (const p of [1, 5, 10, 15, 25, 33, 50, 99]) {
        const off = couponDiscountCents(percent(p), list);
        if (off === null) continue;
        expect(list - off).toBe(checkoutCents(list, p));
      }
    }
  });

  test("it leaves at least 1 € to pay, or it does not apply", () => {
    expect(MIN_CHARGE_CENTS).toBe(100);
    expect(couponDiscountCents(percent(99), 10000)).toBe(9900); // leaves exactly 1,00
    expect(couponDiscountCents(percent(99), 9999)).toBe(9899);
    expect(couponDiscountCents(percent(99), 9900)).toBeNull(); // would leave 0,99
    expect(couponDiscountCents(percent(1), 100)).toBeNull(); // 0,99 left
    expect(couponDiscountCents(percent(1), 101)).toBe(1); // 1,00 left
  });

  test("a price of 1 cent is never discounted", () => {
    expect(couponDiscountCents(percent(1), 1)).toBeNull();
    expect(couponDiscountCents(percent(50), 1)).toBeNull();
    expect(couponDiscountCents(percent(99), 1)).toBeNull();
  });

  test("a percent outside 1..99, or not a whole number, is not a coupon", () => {
    for (const p of [
      0,
      -10,
      100,
      150,
      10.5,
      NaN,
      Infinity,
      "10",
      null,
      undefined,
    ]) {
      expect(couponDiscountCents(percent(p as never), 7000)).toBeNull();
    }
  });
});

describe("couponDiscountCents: fixed", () => {
  test("takes the amount off", () => {
    expect(couponDiscountCents(fixed(500), 7000)).toBe(500);
    expect(couponDiscountCents(fixed(1), 7000)).toBe(1);
  });

  test("only when at least 1 € is left", () => {
    expect(couponDiscountCents(fixed(6900), 7000)).toBe(6900); // 1,00 left
    expect(couponDiscountCents(fixed(6901), 7000)).toBeNull(); // 0,99 left
    expect(couponDiscountCents(fixed(7000), 7000)).toBeNull(); // free
    expect(couponDiscountCents(fixed(9000), 7000)).toBeNull(); // more than the price
  });

  test("not a smaller discount: a 20 € coupon on a 15 € session does not apply", () => {
    expect(couponDiscountCents(fixed(2000), 1500)).toBeNull();
  });

  test("a value that is not a positive whole number of cents is not a coupon", () => {
    for (const v of [
      0,
      -500,
      1.5,
      NaN,
      Infinity,
      "500",
      null,
      undefined,
      2 ** 60,
    ]) {
      expect(couponDiscountCents(fixed(v as never), 7000)).toBeNull();
    }
  });
});

describe("couponDiscountCents: garbage", () => {
  test("a price that is not a positive whole number of cents gets no discount", () => {
    for (const list of [
      0,
      -1,
      -7000,
      NaN,
      Infinity,
      -Infinity,
      70.5,
      "7000",
      null,
      undefined,
      {},
    ]) {
      expect(couponDiscountCents(percent(10), list as never)).toBeNull();
      expect(couponDiscountCents(fixed(500), list as never)).toBeNull();
    }
  });

  test("a missing coupon or an unknown type gets none", () => {
    expect(couponDiscountCents(null, 7000)).toBeNull();
    expect(couponDiscountCents(undefined, 7000)).toBeNull();
    expect(
      couponDiscountCents(
        { discount_type: "bogo", discount_value: 10 } as never,
        7000,
      ),
    ).toBeNull();
    expect(couponDiscountCents("10%" as never, 7000)).toBeNull();
  });

  test("whatever the coupon, the discount is 1 or more and leaves 1 € or more", () => {
    const coupons = [
      ...[1, 2, 5, 10, 20, 33, 50, 75, 99].map(percent),
      ...[1, 50, 100, 500, 1000, 5000].map(fixed),
    ];
    for (let list = 1; list <= 3000; list++) {
      for (const c of coupons) {
        const off = couponDiscountCents(c, list);
        if (off === null) continue;
        expect(off).toBeGreaterThanOrEqual(1);
        expect(list - off).toBeGreaterThanOrEqual(MIN_CHARGE_CENTS);
      }
    }
  });
});

describe("bestCharge", () => {
  const none = {
    couponDiscountCents: 0,
    onlineDiscountCents: 0,
    couponBeaten: false,
  };

  test("the coupon wins when it is the lower price", () => {
    expect(
      bestCharge({
        listCents: 7000,
        onlineDiscountPercent: 0,
        coupon: percent(10),
      }),
    ).toEqual({
      chargeCents: 6300,
      source: "coupon",
      couponDiscountCents: 700,
      onlineDiscountCents: 0,
      couponBeaten: false,
    });
    expect(
      bestCharge({
        listCents: 7000,
        onlineDiscountPercent: 5,
        coupon: percent(20),
      }),
    ).toEqual({
      chargeCents: 5600,
      source: "coupon",
      couponDiscountCents: 1400,
      onlineDiscountCents: 0,
      couponBeaten: false,
    });
  });

  test("a fixed coupon wins too, and the discounts never add up", () => {
    const got = bestCharge({
      listCents: 7000,
      onlineDiscountPercent: 10,
      coupon: fixed(1500),
    });
    expect(got).toEqual({
      chargeCents: 5500,
      source: "coupon",
      couponDiscountCents: 1500,
      onlineDiscountCents: 0,
      couponBeaten: false,
    });
  });

  test("the online discount wins when it is the lower price", () => {
    expect(
      bestCharge({
        listCents: 7000,
        onlineDiscountPercent: 20,
        coupon: percent(10),
      }),
    ).toEqual({
      chargeCents: 5600,
      source: "online",
      couponDiscountCents: 0,
      onlineDiscountCents: 1400,
      couponBeaten: true,
    });
  });

  test("on a tie the online discount wins and the coupon is not used", () => {
    // 10 % online and 10 % coupon: the same 7,00 €.
    expect(
      bestCharge({
        listCents: 7000,
        onlineDiscountPercent: 10,
        coupon: percent(10),
      }),
    ).toEqual({
      chargeCents: 6300,
      source: "online",
      couponDiscountCents: 0,
      onlineDiscountCents: 700,
      couponBeaten: true,
    });
    // A fixed amount that happens to be the same cents.
    expect(
      bestCharge({
        listCents: 7000,
        onlineDiscountPercent: 10,
        coupon: fixed(700),
      }),
    ).toMatchObject({
      source: "online",
      couponDiscountCents: 0,
      couponBeaten: true,
    });
  });

  test("a coupon of the same percent as the online discount never wins, at any price", () => {
    for (let list = 1; list <= 6000; list++) {
      for (const p of [1, 3, 5, 10, 15, 25, 33, 50]) {
        const got = bestCharge({
          listCents: list,
          onlineDiscountPercent: p,
          coupon: percent(p),
        });
        expect(got.source).not.toBe("coupon");
        expect(got.couponDiscountCents).toBe(0);
      }
    }
  });

  test("with the online discount at 0 % a coupon that applies is always used", () => {
    expect(
      bestCharge({
        listCents: 4500,
        onlineDiscountPercent: 0,
        coupon: fixed(100),
      }),
    ).toMatchObject({ source: "coupon", chargeCents: 4400 });
  });

  test("no coupon: the online discount, or the list price when there is none", () => {
    expect(
      bestCharge({ listCents: 7000, onlineDiscountPercent: 10, coupon: null }),
    ).toEqual({
      chargeCents: 6300,
      source: "online",
      couponDiscountCents: 0,
      onlineDiscountCents: 700,
      couponBeaten: false,
    });
    expect(
      bestCharge({ listCents: 7000, onlineDiscountPercent: 0, coupon: null }),
    ).toEqual({ chargeCents: 7000, source: "none", ...none });
  });

  test("a coupon that does not apply to this price is as if there were none", () => {
    // 20 € off a 15 € session would leave nothing.
    expect(
      bestCharge({
        listCents: 1500,
        onlineDiscountPercent: 0,
        coupon: fixed(2000),
      }),
    ).toEqual({ chargeCents: 1500, source: "none", ...none });
    expect(
      bestCharge({
        listCents: 1500,
        onlineDiscountPercent: 10,
        coupon: fixed(2000),
      }),
    ).toMatchObject({ source: "online", chargeCents: 1350 });
  });

  test("couponBeaten: the coupon applied to this price and lost, not merely did not win", () => {
    // 15,00 € less 1,00 € would leave 0,50 €: the coupon does not apply, so
    // it is not "beaten" even though the source is not the coupon.
    expect(
      bestCharge({
        listCents: 150,
        onlineDiscountPercent: 0,
        coupon: fixed(100),
      }),
    ).toMatchObject({ source: "none", couponBeaten: false });
    expect(
      bestCharge({
        listCents: 150,
        onlineDiscountPercent: 10,
        coupon: fixed(100),
      }),
    ).toMatchObject({ source: "online", couponBeaten: false });
    // The online discount is the lower price: the coupon applied and lost.
    expect(
      bestCharge({
        listCents: 7000,
        onlineDiscountPercent: 20,
        coupon: percent(10),
      }),
    ).toMatchObject({ source: "online", couponBeaten: true });
    // Equal price: the online discount keeps it, and that is beaten too.
    expect(
      bestCharge({
        listCents: 7000,
        onlineDiscountPercent: 10,
        coupon: percent(10),
      }),
    ).toMatchObject({ source: "online", couponBeaten: true });
    // The coupon won, or there is none: nothing was beaten.
    expect(
      bestCharge({
        listCents: 7000,
        onlineDiscountPercent: 5,
        coupon: percent(20),
      }),
    ).toMatchObject({ source: "coupon", couponBeaten: false });
    expect(
      bestCharge({ listCents: 7000, onlineDiscountPercent: 20, coupon: null }),
    ).toMatchObject({ couponBeaten: false });
  });

  test("the charge is NOT always payable: the callers must refuse 0 and anything under what the bank takes", () => {
    // The floor guards the coupon only: 50 % online of 1,90 € is 0,95 €,
    // exactly what fullPaymentCharge charges today.
    const small = bestCharge({
      listCents: 190,
      onlineDiscountPercent: 50,
      coupon: null,
    });
    expect(small).toMatchObject({ source: "online", chargeCents: 95 });
    expect(small.chargeCents).toBeLessThan(MIN_CHARGE_CENTS);
    expect(small.chargeCents).toBe(checkoutCents(190, 50));
    // A whole-price online discount charges nothing; no coupon can fix that.
    expect(
      bestCharge({
        listCents: 7000,
        onlineDiscountPercent: 100,
        coupon: percent(10),
      }),
    ).toMatchObject({ source: "online", chargeCents: 0, couponBeaten: true });
    // And a list that is not a price charges 0 too.
    expect(
      bestCharge({
        listCents: NaN,
        onlineDiscountPercent: 0,
        coupon: null,
      }).chargeCents,
    ).toBe(0);
  });

  test("a coupon never takes the charge under 1 €", () => {
    const got = bestCharge({
      listCents: 10000,
      onlineDiscountPercent: 0,
      coupon: percent(99),
    });
    expect(got).toMatchObject({ source: "coupon", chargeCents: 100 });
    expect(
      bestCharge({
        listCents: 9900,
        onlineDiscountPercent: 0,
        coupon: percent(99),
      }),
    ).toMatchObject({ source: "none", chargeCents: 9900 });
  });

  test("an online percent outside 0..100 or not a number is no discount at all", () => {
    for (const p of [
      101,
      250,
      1e9,
      -5,
      -Infinity,
      Infinity,
      NaN,
      "10",
      null,
      undefined,
    ]) {
      expect(
        bestCharge({
          listCents: 7000,
          onlineDiscountPercent: p as never,
          coupon: null,
        }),
      ).toEqual({ chargeCents: 7000, source: "none", ...none });
      // ...and with a coupon the coupon is judged against the full price.
      expect(
        bestCharge({
          listCents: 7000,
          onlineDiscountPercent: p as never,
          coupon: percent(10),
        }),
      ).toMatchObject({ source: "coupon", chargeCents: 6300 });
    }
  });

  test("a price that is not a price charges nothing and says so: the caller must refuse it", () => {
    const refused = { chargeCents: 0, source: "none" as const, ...none };
    for (const list of [
      0,
      -1,
      NaN,
      Infinity,
      70.5,
      "7000",
      null,
      undefined,
      {},
    ]) {
      expect(
        bestCharge({
          listCents: list as never,
          onlineDiscountPercent: 10,
          coupon: percent(10),
        }),
      ).toEqual(refused);
    }
  });

  test("it never throws, whatever it is given", () => {
    expect(() => bestCharge(undefined as never)).not.toThrow();
    expect(() => bestCharge(null as never)).not.toThrow();
    expect(() => bestCharge("7000" as never)).not.toThrow();
    expect(() =>
      bestCharge({
        listCents: 7000,
        onlineDiscountPercent: 5,
        coupon: 42 as never,
      }),
    ).not.toThrow();
    expect(
      bestCharge({
        listCents: 7000,
        onlineDiscountPercent: 5,
        coupon: "x" as never,
      }),
    ).toMatchObject({ source: "online", chargeCents: 6650 });
  });

  test("invariants over many prices, online percents and coupons", () => {
    const coupons = [
      null,
      ...[1, 5, 10, 15, 25, 33, 50, 75, 99].map(percent),
      ...[1, 100, 500, 1000, 2500, 9999].map(fixed),
    ];
    for (let list = 1; list <= 4000; list += 3) {
      for (const online of [0, 1, 5, 10, 33, 50]) {
        const onlineOnly = checkoutCents(list, online);
        for (const coupon of coupons) {
          const got = bestCharge({
            listCents: list,
            onlineDiscountPercent: online,
            coupon,
          });
          // Never above the list price, never above the online-only charge.
          expect(got.chargeCents).toBeLessThanOrEqual(list);
          expect(got.chargeCents).toBeLessThanOrEqual(onlineOnly);
          expect(got.chargeCents).toBeGreaterThanOrEqual(0);
          // Beaten means: it applied to this price and the coupon did not win.
          expect(got.couponBeaten).toBe(
            couponDiscountCents(coupon, list) !== null &&
              got.source !== "coupon",
          );
          if (got.source === "coupon") {
            expect(got.chargeCents).toBeGreaterThanOrEqual(MIN_CHARGE_CENTS);
            expect(got.chargeCents).toBeLessThan(onlineOnly);
            expect(got.couponDiscountCents).toBe(list - got.chargeCents);
            expect(got.onlineDiscountCents).toBe(0);
            expect(got.couponDiscountCents).toBe(
              couponDiscountCents(coupon, list) as number,
            );
          } else if (got.source === "online") {
            // A coupon that did not win leaves EXACTLY the checkout's charge.
            expect(got.chargeCents).toBe(onlineOnly);
            expect(got.couponDiscountCents).toBe(0);
            expect(got.onlineDiscountCents).toBe(list - got.chargeCents);
            expect(got.onlineDiscountCents).toBeGreaterThan(0);
          } else {
            expect(got.chargeCents).toBe(list);
            expect(onlineOnly).toBe(list);
            expect(got.couponDiscountCents).toBe(0);
            expect(got.onlineDiscountCents).toBe(0);
          }
        }
      }
    }
  });
});

describe("bestCharge with no coupon equals fullPaymentCharge", () => {
  // The payment step and the checkout both ask `fullPaymentCharge`, and the
  // coupon rules sit beside it: the online-only charge must be its figure to
  // the cent, or the number shown and the number charged would drift.
  test("every price from 1 cent to 200 € at every whole percent the settings allow", () => {
    for (let list = 1; list <= 20000; list++) {
      for (let p = 0; p <= 50; p++) {
        const got = bestCharge({
          listCents: list,
          onlineDiscountPercent: p,
          coupon: null,
        });
        expect(got.chargeCents).toBe(checkoutCents(list, p));
      }
    }
  });

  test("fractional percents and the extremes of the range", () => {
    for (let list = 1; list <= 20000; list += 7) {
      for (const p of [0.5, 2.5, 7.5, 12.5, 33.3, 66.6, 99, 100]) {
        const got = bestCharge({
          listCents: list,
          onlineDiscountPercent: p,
          coupon: null,
        });
        expect(got.chargeCents).toBe(checkoutCents(list, p));
      }
    }
  });

  test("a few prices to the cent, as a person would read them", () => {
    const cases: [number, number, number][] = [
      [3333, 10, 3000],
      [3333, 50, 1667],
      [1050, 5, 998],
      [9999, 0, 9999],
      [5000, 15, 4250],
    ];
    for (const [list, p, charge] of cases) {
      expect(
        bestCharge({ listCents: list, onlineDiscountPercent: p, coupon: null })
          .chargeCents,
      ).toBe(charge);
      expect(checkoutCents(list, p)).toBe(charge);
    }
  });
});

describe("publicReasonOf", () => {
  // A Record, so adding a reason to the union does not compile until this
  // table says what the public hears for it.
  const expected: Record<CouponRejection, PublicCouponReason> = {
    not_found: "invalid",
    inactive: "invalid",
    not_started: "invalid",
    expired: "invalid",
    exhausted: "invalid",
    not_for_treatment: "not_for_treatment",
    below_minimum: "not_for_treatment",
    client_limit: "not_for_booking",
    not_eligible: "not_for_booking",
    eligibility_unreadable: "not_for_booking",
    needs_newsletter: "needs_newsletter",
    could_not_check: "could_not_check",
  };

  test("each internal reason says what the table says", () => {
    for (const reason of Object.keys(expected) as CouponRejection[]) {
      expect(publicReasonOf(reason)).toBe(expected[reason]);
    }
  });

  test("the public hears five words at most, and a missing, off, early, ended or used-up coupon sounds the same", () => {
    const heard = new Set(
      (Object.keys(expected) as CouponRejection[]).map(publicReasonOf),
    );
    expect(heard.size).toBeLessThanOrEqual(5);
    expect(heard).toEqual(
      new Set<PublicCouponReason>([
        "invalid",
        "not_for_treatment",
        "not_for_booking",
        "needs_newsletter",
        "could_not_check",
      ]),
    );
  });

  test("the newsletter is the only personal condition with a word of its own", () => {
    const named = (Object.keys(expected) as CouponRejection[]).filter(
      (reason) => publicReasonOf(reason) === "needs_newsletter",
    );
    expect(named).toEqual(["needs_newsletter"]);
    expect(publicReasonOf("not_eligible")).toBe("not_for_booking");
    expect(publicReasonOf("client_limit")).toBe("not_for_booking");
  });

  test("a reason it does not know says the least", () => {
    expect(publicReasonOf("something_new" as never)).toBe("invalid");
  });
});
