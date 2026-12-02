import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { withClaim } from "@/lib/bookings/draft-claim";
import type { Visitor } from "@/lib/bookings/visitor";
import { fullPaymentCharge } from "@/lib/payments/amounts";
import { newClientConditions } from "./eligibility";
import type { BuyerFacts } from "./facts";
import { fakeCouponDb, type CouponTables, type Row } from "./fake-coupon-db";
import {
  callerKey,
  COUPON_PREVIEW_ADDRESS_LIMIT,
  COUPON_PREVIEW_CODE_MAX,
  COUPON_PREVIEW_DEADLINE_MS,
  COUPON_PREVIEW_LIMIT,
  createPreviewBrakes,
  previewCouponCore,
  readOnlyDatabase,
  type PreviewCouponReason,
  type PreviewCouponResult,
  type PreviewDeps,
} from "./preview";
import { publicReasonOf, type BestCharge } from "./rules";
import type { CouponRejection, CouponVerdict } from "./types";
import type { JudgeInput } from "./validate";

/**
 * `previewCoupon` run for real over `fakeCouponDb` (the coupon tables are not
 * live yet, see that file for what the fake can and cannot show). The judge is
 * the real one except where a test needs a verdict the judge would never give
 * today (to prove what the projection does with it). Nothing here mocks a
 * module: every dependency is handed in, which is also how the code is built.
 * The online discount is read from an `app_settings` row, as in production.
 */

// The claim cookie is signed with a server secret; the tests have no keys.
process.env.BOOKING_CLAIM_SECRET ??= "test-booking-claim-secret";

const NOW = new Date("2026-12-01T10:00:00Z");
const SERVICE = "manual-therapies";
const TIER = "11111111-1111-4111-8111-111111111111";
const OTHER_TIER = "22222222-2222-4222-8222-222222222222";
const PERSON = "6f1c2a3e-1111-4222-8333-444455556662";
const SEGMENT = "6f1c2a3e-1111-4222-8333-444455556661";
const BOOKING = "00000000-0000-4000-8000-0000000000aa";
const OTHER_BOOKING = "00000000-0000-4000-8000-0000000000bb";
const ANA = "ana@x.com";

let errors: ReturnType<typeof spyOn>;
beforeEach(() => {
  errors = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => errors.mockRestore());

const coupon = (extra: Row = {}): Row => ({
  id: "cp-1",
  code: "WELCOME10",
  // Everything below must never reach the browser.
  name: "Internal: VIP women of the spring list",
  discount_type: "percent",
  discount_value: 10,
  service_ids: [],
  tier_ids: [],
  starts_at: null,
  ends_at: null,
  max_redemptions: null,
  max_per_client: 1,
  eligibility: { kind: "everyone" },
  active: true,
  ...extra,
});

const tier = (extra: Row = {}): Row => ({
  id: TIER,
  service_id: SERVICE,
  price_eur: 70,
  price_center_eur: 80,
  active: true,
  ...extra,
});

/** The `payments` row as the database holds it (with the deposit of old days). */
const paymentsRow = (value: unknown): Row => ({
  key: "payments",
  value,
  updated_at: "2026-11-24T10:00:00Z",
  updated_by: null,
});

const body = (extra: Record<string, unknown> = {}) => ({
  code: "WELCOME10",
  serviceId: SERVICE,
  tierId: TIER,
  email: ANA,
  ...extra,
});

/** The booking she is paying, as the public form leaves it: waiting for the bank. */
const pendingBooking = (extra: Row = {}): Row => ({
  id: BOOKING,
  status: "pending",
  payment_status: "pending",
  email: ANA,
  ...extra,
});

/** What `loadBuyerFacts` would answer for a person: new, not subscribed. */
const buyer = (extra: Partial<BuyerFacts["facts"]> = {}): BuyerFacts => ({
  contactId: PERSON,
  facts: {
    language: "es",
    newsletter: false,
    serviceIds: [],
    bookingsCount: 0,
    lastBookingDate: null,
    ...extra,
  },
});

const visitor = (ip: string | null, claims: string | null = null): Visitor => ({
  claims,
  ip,
});
/** An address no other test uses, so the instance's own brakes stay out of the way. */
let ipSeq = 0;
const uniqueIp = () => `198.18.${(++ipSeq >> 8) & 255}.${ipSeq & 255}`;

type Setup = {
  coupon?: Row | null;
  tier?: Row | null;
  tables?: CouponTables;
  /** The online discount of `app_settings.payments`, in percent. */
  online?: number;
  /** What `loadBuyerFacts` answers; `"real"` runs the real one over the fake. */
  facts?: BuyerFacts | "failed" | "real";
  fail?: (table: string) => boolean;
  throws?: (table: string) => boolean;
  deps?: PreviewDeps;
};

async function run(raw: unknown, setup: Setup = {}) {
  const row = setup.coupon === undefined ? coupon() : setup.coupon;
  const tierRow = setup.tier === undefined ? tier() : setup.tier;
  const tables: CouponTables = {
    coupons: row ? [row] : [],
    service_tiers: tierRow ? [tierRow] : [],
    app_settings:
      setup.online === undefined
        ? []
        : [
            paymentsRow({
              fullPaymentDiscountPercent: setup.online,
              depositPercent: 50,
            }),
          ],
    ...setup.tables,
  };
  const { db, log } = fakeCouponDb(tables, {
    fail: setup.fail,
    throws: setup.throws,
  });
  const asked: { email: string; excludeBookingId: string | null }[] = [];
  // `null`: no stand-in, the real loader of her history runs over the fake.
  const stub = setup.facts === "real" ? null : (setup.facts ?? buyer());
  const result = await previewCouponCore(raw, {
    db,
    now: NOW,
    ...(stub === null
      ? {}
      : {
          loadFacts: async (email, options) => {
            asked.push({ email, ...options });
            return stub;
          },
        }),
    ...setup.deps,
  });
  return { result, log, asked, tables };
}

const keys = (value: object) => Object.keys(value).sort();
const OK_KEYS = [
  "chargeCents",
  "code",
  "couponBeaten",
  "couponDiscountCents",
  "discountType",
  "discountValue",
  "listCents",
  "ok",
  "onlineDiscountCents",
  "source",
];

/** A verdict the real judge would give, to feed the projection. */
const okVerdict = (charge: Partial<BestCharge> = {}): CouponVerdict => ({
  ok: true,
  coupon: coupon() as unknown as Extract<CouponVerdict, { ok: true }>["coupon"],
  charge: {
    chargeCents: 6_300,
    source: "coupon",
    couponDiscountCents: 700,
    onlineDiscountCents: 0,
    couponBeaten: false,
    ...charge,
  },
});

const forged = (verdict: unknown): PreviewDeps => ({
  judge: async () => verdict as CouponVerdict,
});

const COULD_NOT_CHECK: PreviewCouponResult = {
  ok: false,
  reason: "could_not_check",
};
const RATE_LIMITED: PreviewCouponResult = { ok: false, reason: "rate_limited" };
const INVALID_REQUEST: PreviewCouponResult = {
  ok: false,
  reason: "invalid_request",
};

// Every internal reason, so a new one cannot be added without a decision here.
const REJECTIONS: Record<CouponRejection, true> = {
  not_found: true,
  inactive: true,
  not_started: true,
  expired: true,
  exhausted: true,
  client_limit: true,
  not_for_treatment: true,
  below_minimum: true,
  needs_newsletter: true,
  not_eligible: true,
  eligibility_unreadable: true,
  could_not_check: true,
};

describe("previewCoupon: a coupon that works", () => {
  test("a percent coupon: the answer, with the cents of the rules", async () => {
    const { result } = await run(body());
    expect(result).toEqual({
      ok: true,
      code: "WELCOME10",
      discountType: "percent",
      discountValue: 10,
      listCents: 7_000,
      chargeCents: 6_300,
      couponDiscountCents: 700,
      onlineDiscountCents: 0,
      source: "coupon",
      couponBeaten: false,
    });
    expect(keys(result)).toEqual(OK_KEYS);
  });

  test("a fixed coupon takes off its cents, not euros", async () => {
    const { result } = await run(body(), {
      coupon: coupon({ discount_type: "fixed", discount_value: 500 }),
    });
    expect(result).toMatchObject({
      ok: true,
      discountType: "fixed",
      discountValue: 500,
      listCents: 7_000,
      chargeCents: 6_500,
      couponDiscountCents: 500,
      source: "coupon",
    });
  });

  test("what was typed is normalised, and the code answered is the stored one", async () => {
    const { result } = await run(body({ code: "  welcome10 " }));
    expect(result).toMatchObject({ ok: true, code: "WELCOME10" });
  });

  test("the online discount beats the coupon: its numbers, and the coupon is 'beaten'", async () => {
    const { result } = await run(body(), { online: 20 });
    expect(result).toEqual({
      ok: true,
      code: "WELCOME10",
      discountType: "percent",
      discountValue: 10,
      listCents: 7_000,
      chargeCents: 5_600,
      couponDiscountCents: 0,
      onlineDiscountCents: 1_400,
      source: "online",
      couponBeaten: true,
    });
  });

  test("a tie goes to the online discount, and the coupon is still 'beaten'", async () => {
    const { result } = await run(body(), { online: 10 });
    expect(result).toMatchObject({
      ok: true,
      chargeCents: 6_300,
      source: "online",
      couponBeaten: true,
      couponDiscountCents: 0,
    });
  });

  test("a coupon that beats a smaller online discount wins", async () => {
    const { result } = await run(body(), { online: 5 });
    expect(result).toMatchObject({
      ok: true,
      chargeCents: 6_300,
      source: "coupon",
      couponBeaten: false,
    });
  });

  test("a price that is a trap for floats (4.35, as text) is the cents the checkout charges", async () => {
    // A 1 % coupon takes off 4 cents of 435 and the online discount (10 %)
    // wins, so the numbers are the online path's: they must be the very ones
    // `fullPaymentCharge` gives the checkout for the same price and setting.
    const settings = { fullPaymentDiscountPercent: 10 };
    const { chargeEur } = fullPaymentCharge(4.35, settings);
    const { result } = await run(body(), {
      tier: tier({ price_eur: "4.35" }),
      coupon: coupon({ discount_value: 1 }),
      online: 10,
    });
    expect(result).toMatchObject({
      ok: true,
      listCents: 435,
      chargeCents: Math.round(chargeEur * 100),
      source: "online",
      couponBeaten: true,
    });
  });

  test("the price is the web one, else the centre's, as the checkout reads it", async () => {
    const { result } = await run(body(), {
      tier: tier({ price_eur: null, price_center_eur: "80.00" }),
    });
    expect(result).toMatchObject({ ok: true, listCents: 8_000 });
  });

  test("the answer holds nothing of the coupon the browser was not meant to have", async () => {
    const { result } = await run(body());
    const wire = JSON.stringify(result);
    for (const secret of [
      "Internal",
      "VIP",
      "cp-1",
      "everyone",
      "eligibility",
      "max_per_client",
    ]) {
      expect(wire).not.toContain(secret);
    }
  });
});

describe("previewCoupon: the online discount is read as the checkout reads it", () => {
  test("a row that is missing, malformed or out of range is no discount", async () => {
    for (const value of [
      undefined,
      null,
      {},
      "20",
      { fullPaymentDiscountPercent: 80 },
    ]) {
      const { result } = await run(body(), {
        tables: {
          app_settings: value === undefined ? [] : [paymentsRow(value)],
        },
      });
      expect({ value, result }).toMatchObject({
        value,
        result: { ok: true, source: "coupon", onlineDiscountCents: 0 },
      });
    }
  });

  test("a settings read that fails or throws is no discount, and the check still answers", async () => {
    for (const setup of [
      { fail: (t: string) => t === "app_settings" },
      { throws: (t: string) => t === "app_settings" },
    ]) {
      const { result } = await run(body(), { ...setup, online: 20 });
      expect(result).toMatchObject({
        ok: true,
        source: "coupon",
        chargeCents: 6_300,
        onlineDiscountCents: 0,
      });
    }
  });
});

describe("previewCoupon: what it sends to the judge", () => {
  test("no booking id when none was sent: the key is not there at all", async () => {
    let seen: JudgeInput | null = null;
    await run(body(), {
      deps: {
        judge: async (input) => {
          seen = input;
          return okVerdict();
        },
      },
    });
    expect(seen).not.toBeNull();
    expect("bookingId" in seen!).toBe(false);
    expect(seen).toMatchObject({
      code: "WELCOME10",
      serviceId: SERVICE,
      tierId: TIER,
      listCents: 7_000,
      onlineDiscountPercent: 0,
      email: ANA,
    });
  });

  test("the real judge asks for her history leaving no booking out, even with a booking id honoured", async () => {
    const claimed = { visitor: visitor(null, withClaim(null, BOOKING)) };
    const { asked } = await run(body({ bookingId: BOOKING }), {
      coupon: coupon({
        eligibility: { kind: "conditions", conditions: newClientConditions() },
      }),
      tables: { bookings: [pendingBooking()] },
      deps: claimed,
    });
    expect(asked).toEqual([{ email: ANA, excludeBookingId: null }]);
  });

  test("the code is handed over as typed: the judge is the one that normalises", async () => {
    let code: unknown;
    await run(body({ code: "  weird CODE " }), {
      deps: {
        judge: async (input) => {
          code = input.code;
          return okVerdict();
        },
      },
    });
    expect(code).toBe("  weird CODE ");
  });

  test("the online discount is the one of the settings", async () => {
    let percent: unknown;
    await run(body(), {
      online: 15,
      deps: {
        judge: async (input) => {
          percent = input.onlineDiscountPercent;
          return okVerdict();
        },
      },
    });
    expect(percent).toBe(15);
  });
});

describe("previewCoupon: her own reserved use, when she comes back from the bank", () => {
  // `max_per_client` 1 and her own live use of the coupon, on the booking she
  // is paying: with the booking id the use is left out of her count, without
  // it she would be told the coupon is spent because of that very use.
  const own = (extra: Row = {}): Row => ({
    id: "r-1",
    coupon_id: "cp-1",
    booking_id: BOOKING,
    email: ANA,
    ...extra,
  });
  const holder = (id = BOOKING) => ({
    visitor: visitor(null, withClaim(null, id)),
  });
  const back = (extra: Setup = {}) => ({
    tables: {
      coupon_redemptions: [own()],
      bookings: [pendingBooking()],
      ...extra.tables,
    },
    ...extra,
  });

  test("without the booking id her own use counts against her", async () => {
    const { result } = await run(body(), back());
    expect(result).toEqual({ ok: false, reason: "not_for_booking" });
  });

  test("with it, from the browser that holds its claim, the coupon works", async () => {
    const { result } = await run(
      body({ bookingId: BOOKING }),
      back({ deps: holder() }),
    );
    expect(result).toMatchObject({ ok: true, code: "WELCOME10" });
  });

  test("the same for a coupon whose total uses her own use took", async () => {
    const limited = coupon({ max_redemptions: 1, max_per_client: 3 });
    const without = await run(body(), { ...back(), coupon: limited });
    expect(without.result).toEqual({ ok: false, reason: "invalid" });
    const withId = await run(body({ bookingId: BOOKING }), {
      ...back({ deps: holder() }),
      coupon: limited,
    });
    expect(withId.result.ok).toBe(true);
  });

  test("it forgives HER use only: another person's keeps counting", async () => {
    const { result } = await run(body({ bookingId: BOOKING }), {
      coupon: coupon({ max_redemptions: 1 }),
      tables: {
        coupon_redemptions: [
          own({ booking_id: OTHER_BOOKING, email: "other@y.com" }),
        ],
        bookings: [
          pendingBooking(),
          pendingBooking({ id: OTHER_BOOKING, email: "other@y.com" }),
        ],
      },
      deps: holder(),
    });
    expect(result).toEqual({ ok: false, reason: "invalid" });
  });

  const ignored: [string, Row[], PreviewDeps | null][] = [
    ["a CONFIRMED booking", [pendingBooking({ status: "confirmed" })], null],
    ["a completed booking", [pendingBooking({ status: "completed" })], null],
    [
      "a booking that already holds money",
      [pendingBooking({ payment_status: "paid" })],
      null,
    ],
    [
      "a booking with a deposit paid",
      [pendingBooking({ payment_status: "deposit_paid" })],
      null,
    ],
    [
      "a booking whose payment was refunded",
      [pendingBooking({ payment_status: "refunded" })],
      null,
    ],
    [
      "a booking of ANOTHER address",
      [pendingBooking({ email: "other@y.com" })],
      null,
    ],
    ["a booking with no address", [pendingBooking({ email: null })], null],
    ["a booking that is not there", [], null],
    // The claim is the browser's, whatever the id says.
    [
      "an id she holds no claim of",
      [pendingBooking()],
      { visitor: visitor(null, null) },
    ],
    [
      "an id whose claim is another booking's",
      [pendingBooking()],
      holder(OTHER_BOOKING),
    ],
    [
      "an id with a forged claim",
      [pendingBooking()],
      { visitor: visitor(null, `${BOOKING}.not-a-signature`) },
    ],
    ["a call with no visitor at all", [pendingBooking()], {}],
  ];
  for (const [label, bookings, deps] of ignored) {
    test(`${label} is ignored, silently: the answer is the one without an id`, async () => {
      const { result } = await run(body({ bookingId: BOOKING }), {
        tables: { coupon_redemptions: [own()], bookings },
        deps: deps ?? holder(),
      });
      expect(result).toEqual({ ok: false, reason: "not_for_booking" });
      expect(keys(result)).toEqual(["ok", "reason"]);
    });
  }

  test("a booking read that fails ignores the id, and says nothing", async () => {
    const { result } = await run(body({ bookingId: BOOKING }), {
      ...back({ deps: holder() }),
      fail: (table) => table === "bookings",
    });
    expect(result).toEqual({ ok: false, reason: "not_for_booking" });
  });

  test("a stranger's id costs no read of bookings at all", async () => {
    const { log } = await run(body({ bookingId: BOOKING }), {
      ...back({ deps: { visitor: visitor(null, null) } }),
    });
    expect(log.some((q) => q.table === "bookings")).toBe(false);
  });

  const honoured: [string, Row][] = [
    ["a pending booking waiting for its payment", pendingBooking()],
    [
      "a pending booking whose last payment failed",
      pendingBooking({ payment_status: "failed" }),
    ],
    ["a draft", pendingBooking({ status: "draft", payment_status: null })],
    [
      "an address written in other letters",
      pendingBooking({ email: "ANA@X.COM" }),
    ],
  ];
  for (const [label, booking] of honoured) {
    test(`${label} is honoured`, async () => {
      const { result } = await run(body({ bookingId: BOOKING }), {
        tables: { coupon_redemptions: [own()], bookings: [booking] },
        deps: holder(),
      });
      expect(result.ok).toBe(true);
    });
  }

  test("the id may come in capitals: it reaches the judge in the form the database prints", async () => {
    const upper = BOOKING.toUpperCase();
    let seen: JudgeInput | null = null;
    await run(body({ bookingId: upper }), {
      tables: { bookings: [pendingBooking()] },
      deps: {
        ...holder(),
        judge: async (input) => {
          seen = input;
          return okVerdict();
        },
      },
    });
    expect(seen!.bookingId).toBe(BOOKING);
  });

  test("the judge gets the id only when every condition holds, and no key otherwise", async () => {
    const asked = async (bookings: Row[], deps: PreviewDeps) => {
      let seen: JudgeInput | null = null;
      await run(body({ bookingId: BOOKING }), {
        tables: { bookings },
        deps: {
          ...deps,
          judge: async (input) => {
            seen = input;
            return okVerdict();
          },
        },
      });
      return seen as JudgeInput | null;
    };
    expect((await asked([pendingBooking()], holder()))?.bookingId).toBe(
      BOOKING,
    );
    for (const [bookings, deps] of [
      [[pendingBooking({ status: "confirmed" })], holder()],
      [[pendingBooking({ status: "cancelled" })], holder()],
      [[pendingBooking({ status: "completed" })], holder()],
      [[pendingBooking({ email: "other@y.com" })], holder()],
      [[pendingBooking({ payment_status: "paid" })], holder()],
      [[pendingBooking()], { visitor: visitor(null, null) }],
      [[pendingBooking()], holder(OTHER_BOOKING)],
      [[], holder()],
    ] as [Row[], PreviewDeps][]) {
      const seen = await asked(bookings, deps);
      expect(seen).not.toBeNull();
      expect("bookingId" in seen!).toBe(false);
    }
  });

  test("an id that is null is the same as none", async () => {
    const { result } = await run(body({ bookingId: null }));
    expect(result.ok).toBe(true);
  });
});

describe("previewCoupon: a no says only what the public may hear", () => {
  test("every internal reason becomes its public one, with no other key", async () => {
    for (const reason of Object.keys(REJECTIONS) as CouponRejection[]) {
      const { result } = await run(body(), {
        deps: {
          judge: async () =>
            ({
              ok: false,
              reason,
              publicReason: publicReasonOf(reason),
              // What a careless future judge might hand over: none of it may leave.
              coupon: coupon(),
              name: "Internal: VIP",
            }) as unknown as CouponVerdict,
        },
      });
      expect(result).toEqual({ ok: false, reason: publicReasonOf(reason) });
      expect(keys(result)).toEqual(["ok", "reason"]);
      expect(JSON.stringify(result)).not.toContain("VIP");
    }
  });

  test("a public reason the code does not know is 'could not check'", async () => {
    const { result } = await run(body(), {
      deps: forged({ ok: false, reason: "not_found", publicReason: "secret" }),
    });
    expect(result).toEqual(COULD_NOT_CHECK);
  });

  test("the real judge: each refusal reaches the browser as its public word", async () => {
    const cases: [string, Setup, PreviewCouponReason][] = [
      ["no such code", { coupon: null }, "invalid"],
      ["switched off", { coupon: coupon({ active: false }) }, "invalid"],
      [
        "ended",
        { coupon: coupon({ ends_at: "2026-11-01T00:00:00Z" }) },
        "invalid",
      ],
      [
        "used up",
        {
          coupon: coupon({ max_redemptions: 1 }),
          tables: {
            coupon_redemptions: [
              {
                id: "r-1",
                coupon_id: "cp-1",
                booking_id: "b-1",
                email: "z@y.com",
              },
            ],
            bookings: [{ id: "b-1", status: "confirmed" }],
          },
        },
        "invalid",
      ],
      [
        "another treatment",
        { coupon: coupon({ tier_ids: [OTHER_TIER] }) },
        "not_for_treatment",
      ],
      [
        "would leave under a euro",
        { coupon: coupon({ discount_type: "fixed", discount_value: 6_950 }) },
        "not_for_treatment",
      ],
      [
        "not for new clients",
        {
          coupon: coupon({
            eligibility: {
              kind: "conditions",
              conditions: newClientConditions(),
            },
          }),
          facts: buyer({ bookingsCount: 3 }),
        },
        "not_for_booking",
      ],
      [
        "her history cannot be read",
        {
          coupon: coupon({
            eligibility: {
              kind: "conditions",
              conditions: newClientConditions(),
            },
          }),
          facts: "failed" as const,
        },
        "could_not_check",
      ],
      [
        "the coupon read fails",
        { fail: (table: string) => table === "coupons" },
        "could_not_check",
      ],
    ];
    for (const [label, setup, reason] of cases) {
      const { result } = await run(body(), setup);
      expect({ label, result }).toEqual({
        label,
        result: { ok: false, reason },
      });
      expect(keys(result)).toEqual(["ok", "reason"]);
    }
  });

  test("two different personal conditions (and the per-client limit) are answered identically", async () => {
    const forNew = coupon({
      eligibility: { kind: "conditions", conditions: newClientConditions() },
    });
    // New AND subscribed, asked by somebody who is neither: the newsletter is
    // not all she lacks, so it is not named.
    const forSubscribers = coupon({
      eligibility: {
        kind: "conditions",
        conditions: newClientConditions({
          newClients: true,
          newsletterOnly: true,
        }),
      },
    });
    const unreadable = coupon({ eligibility: { kind: "nobody-knows" } });
    const usedByHer = coupon({ max_per_client: 1 });

    const history = buyer({ bookingsCount: 4, newsletter: false });
    const answers = await Promise.all([
      run(body(), { coupon: forNew, facts: history }),
      run(body(), { coupon: forSubscribers, facts: history }),
      run(body(), { coupon: unreadable, facts: history }),
      run(body(), {
        coupon: usedByHer,
        tables: {
          coupon_redemptions: [
            { id: "r-1", coupon_id: "cp-1", booking_id: "b-1", email: ANA },
          ],
          bookings: [{ id: "b-1", status: "confirmed" }],
        },
      }),
    ]);
    const [first, ...rest] = answers.map((a) => a.result);
    expect(first).toEqual({ ok: false, reason: "not_for_booking" });
    for (const other of rest) expect(other).toEqual(first!);
  });

  test("the newsletter is the one condition she is told, when it is all she lacks, and the answer is only that word", async () => {
    const forSubscribers = coupon({
      eligibility: {
        kind: "conditions",
        conditions: newClientConditions({
          newClients: false,
          newsletterOnly: true,
        }),
      },
    });
    const { result } = await run(body(), {
      coupon: forSubscribers,
      facts: buyer({ bookingsCount: 4, newsletter: false }),
    });
    expect(result).toEqual({ ok: false, reason: "needs_newsletter" });
    const subscribed = await run(body(), {
      coupon: forSubscribers,
      facts: buyer({ bookingsCount: 4, newsletter: true }),
    });
    expect(subscribed.result.ok).toBe(true);
  });
});

describe("previewCoupon: the figures must add up or nothing is shown", () => {
  const refusedAsUnchecked: [string, Partial<BestCharge>][] = [
    ["a charge of 0", { chargeCents: 0, couponDiscountCents: 7_000 }],
    [
      "a negative charge",
      { chargeCents: -100, source: "coupon", couponDiscountCents: 7_100 },
    ],
    ["the coupon changed nothing (none)", { source: "none" }],
    [
      "none, with nothing taken off",
      {
        source: "none",
        chargeCents: 7_000,
        couponDiscountCents: 0,
        onlineDiscountCents: 0,
      },
    ],
    [
      "the online price with the coupon NOT beaten",
      {
        source: "online",
        chargeCents: 6_300,
        couponDiscountCents: 0,
        onlineDiscountCents: 700,
        couponBeaten: false,
      },
    ],
    [
      "parts that do not sum to the list price",
      { chargeCents: 6_300, couponDiscountCents: 600 },
    ],
    ["a charge that is not a whole number", { chargeCents: 6_300.5 }],
    ["a charge that is NaN", { chargeCents: Number.NaN }],
    [
      "a coupon source that also took the online discount",
      { onlineDiscountCents: 100, chargeCents: 6_200 },
    ],
    ["an unknown source", { source: "magic" as never }],
  ];
  for (const [label, charge] of refusedAsUnchecked) {
    test(`${label} is 'could not check'`, async () => {
      const { result } = await run(body(), {
        deps: forged(okVerdict(charge)),
      });
      expect(result).toEqual(COULD_NOT_CHECK);
    });
  }

  test("a leaked extra field on the judge's charge or coupon does not reach the browser", async () => {
    const verdict = okVerdict();
    (verdict as { charge: Record<string, unknown> }).charge.debug = "SECRET";
    const { result } = await run(body(), { deps: forged(verdict) });
    expect(keys(result)).toEqual(OK_KEYS);
    expect(JSON.stringify(result)).not.toContain("SECRET");
    expect(JSON.stringify(result)).not.toContain("VIP");
  });
});

describe("previewCoupon: a treatment it cannot price says nothing about the coupon", () => {
  // `could_not_check`, not `invalid`: "your coupon is not valid" would be a
  // lie about a coupon that may be perfectly good, and the answer must not
  // depend on the code (it would tell a stranger which session types exist).
  const cases: [string, Setup][] = [
    [
      "a session type of another service",
      { tier: tier({ service_id: "facial-therapies" }) },
    ],
    ["a session type that is switched off", { tier: tier({ active: false }) }],
    [
      "a session type with no price",
      { tier: tier({ price_eur: null, price_center_eur: null }) },
    ],
    ["a session type priced 0", { tier: tier({ price_eur: 0 }) }],
    ["a price that is not a number", { tier: tier({ price_eur: "free" }) }],
    ["a session type that does not exist", { tier: null }],
    ["a tier read that fails", { fail: (t) => t === "service_tiers" }],
  ];
  for (const [label, setup] of cases) {
    test(`${label}: could not check, and the coupon is not even read`, async () => {
      const { result, log } = await run(body(), setup);
      expect(result).toEqual(COULD_NOT_CHECK);
      expect(log.some((q) => q.table === "coupons")).toBe(false);
    });
  }

  test("the answer is the same for a good code and for garbage", async () => {
    const good = await run(body(), { tier: tier({ active: false }) });
    const bad = await run(body({ code: "no such code!" }), {
      tier: tier({ active: false }),
    });
    expect(good.result).toEqual(bad.result);
  });

  test("a judge that throws is 'could not check', and says nothing of why", async () => {
    const { result } = await run(body(), {
      deps: {
        judge: async () => {
          throw new Error("relation coupons does not exist");
        },
      },
    });
    expect(result).toEqual(COULD_NOT_CHECK);
    expect(JSON.stringify(result)).not.toContain("relation");
  });
});

describe("previewCoupon: the input is strict", () => {
  test("anything that is not an object with the keys is not a request", async () => {
    for (const raw of [null, undefined, "x", 7, [], [body()], {}]) {
      const { result, log } = await run(raw);
      expect(result).toEqual(INVALID_REQUEST);
      expect(log).toHaveLength(0);
    }
  });

  test("an extra key refuses the whole call", async () => {
    const extras: Record<string, unknown>[] = [
      { price: 1 },
      { amountEur: 0.01 },
      { listCents: 100 },
      { couponId: "cp-1" },
      { onlineDiscountPercent: 100 },
      { now: "2026-01-01" },
      { draftId: BOOKING },
      { contactId: PERSON },
    ];
    for (const extra of extras) {
      const { result, log } = await run(body(extra));
      expect({ extra, result }).toEqual({ extra, result: INVALID_REQUEST });
      expect(log).toHaveLength(0);
    }
  });

  test("the booking id is optional, and must be a uuid when it is there", async () => {
    expect((await run(body())).result.ok).toBe(true);
    expect((await run(body({ bookingId: BOOKING }))).result.ok).toBe(true);
    expect((await run(body({ bookingId: null }))).result.ok).toBe(true);
    for (const bookingId of ["not-a-uuid", 7, "", {}, [BOOKING]]) {
      const { result } = await run(body({ bookingId }));
      expect({ bookingId, result }).toEqual({
        bookingId,
        result: INVALID_REQUEST,
      });
    }
  });

  test("a missing or wrong field refuses the call", async () => {
    const wrong: Record<string, unknown>[] = [
      { tierId: "not-a-uuid" },
      { tierId: null },
      { tierId: 7 },
      { email: "not an email" },
      { email: "" },
      { email: `${"a".repeat(250)}@x.com` },
      { serviceId: "" },
      { serviceId: "   " },
      { serviceId: "x".repeat(65) },
      { serviceId: 3 },
      { code: 12345 },
      { code: null },
      { code: "x".repeat(COUPON_PREVIEW_CODE_MAX + 1) },
    ];
    for (const extra of wrong) {
      const { result } = await run(body(extra));
      expect({ extra, result }).toEqual({ extra, result: INVALID_REQUEST });
    }
    // Each of the four keys is required.
    for (const missing of ["code", "serviceId", "tierId", "email"]) {
      const partial: Record<string, unknown> = body();
      delete partial[missing];
      expect({ missing, result: (await run(partial)).result }).toEqual({
        missing,
        result: INVALID_REQUEST,
      });
    }
  });

  test("an empty or odd code is a code that is not valid, not a broken request", async () => {
    for (const code of ["", "   ", "no such code!", "x".repeat(150)]) {
      const { result } = await run(body({ code }), { coupon: null });
      expect({ code, result }).toEqual({
        code,
        result: { ok: false, reason: "invalid" },
      });
    }
  });
});

describe("previewCoupon: the caller's key", () => {
  test("an IPv4 address is itself, in its plain form", () => {
    expect(callerKey("203.0.113.7")).toBe("203.0.113.7");
    expect(callerKey(" 203.000.113.007 ")).toBe("203.0.113.7");
  });

  test("an IPv6 address is its /64, however it is written", () => {
    const key = "v6:2001:db8:1:2";
    expect(callerKey("2001:db8:1:2::1")).toBe(key);
    expect(callerKey("2001:DB8:1:2:aaaa:bbbb:cccc:dddd")).toBe(key);
    expect(callerKey("2001:0db8:0001:0002:0000:0000:0000:0001")).toBe(key);
    expect(callerKey("2001:db8:1:3::1")).not.toBe(key);
    expect(callerKey("2001:db8:1:2:0:0:0:0")).toBe(key);
    expect(callerKey("::1")).toBe("v6:0:0:0:0");
    expect(callerKey("::")).toBe("v6:0:0:0:0");
    expect(callerKey("64:ff9b::192.0.2.33")).toBe("v6:64:ff9b:0:0");
  });

  test("an IPv4 address in IPv6 clothes is the IPv4 address", () => {
    expect(callerKey("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(callerKey("::FFFF:203.0.113.7")).toBe("203.0.113.7");
  });

  test("missing or malformed is no key, which is no limit", () => {
    for (const bad of [
      null,
      undefined,
      "",
      "   ",
      "garbage",
      "1.2.3",
      "300.1.1.1",
      "1.2.3.4.5",
      "1:2:3",
      "1::2::3",
      "12345::1",
      "2001:db8:1:2:3:4:5:6:7",
      "1:2:3:4:5:6:7:8::",
      "g::1",
    ]) {
      expect({ bad, key: callerKey(bad) }).toEqual({ bad, key: null });
    }
  });
});

describe("previewCoupon: the brakes, per caller", () => {
  const brakes = (now?: () => number) => createPreviewBrakes({ now });

  test("the limits are 20 checks and 5 addresses in ten minutes", () => {
    expect(COUPON_PREVIEW_LIMIT).toEqual({ max: 20, windowMs: 600_000 });
    expect(COUPON_PREVIEW_ADDRESS_LIMIT).toEqual({
      max: 5,
      windowMs: 600_000,
    });
  });

  test("20 checks pass, the 21st is limited and reads nothing", async () => {
    const deps = { brakes: brakes(), visitor: visitor("203.0.113.7") };
    for (let i = 0; i < 20; i++) {
      const { result } = await run(body(), { deps });
      expect(result.ok).toBe(true);
    }
    const { result, log } = await run(body(), { deps });
    expect(result).toEqual(RATE_LIMITED);
    expect(keys(result)).toEqual(["ok", "reason"]);
    expect(log).toHaveLength(0);
  });

  test("a sixth different address is limited, and reads nothing", async () => {
    const deps = { brakes: brakes(), visitor: visitor("203.0.113.8") };
    for (let i = 0; i < 5; i++) {
      const { result } = await run(body({ email: `person${i}@x.com` }), {
        deps,
      });
      expect(result.ok).toBe(true);
    }
    const { result, log } = await run(body({ email: "person5@x.com" }), {
      deps,
    });
    expect(result).toEqual(RATE_LIMITED);
    expect(log).toHaveLength(0);
  });

  test("one caller trying 50 different addresses gets 5 of them", async () => {
    const deps = { brakes: brakes(), visitor: visitor("203.0.113.9") };
    const answers: PreviewCouponResult[] = [];
    for (let i = 0; i < 50; i++) {
      answers.push(
        (await run(body({ email: `person${i}@x.com` }), { deps })).result,
      );
    }
    expect(answers.filter((a) => a.ok)).toHaveLength(5);
    expect(
      answers.slice(5).every((a) => !a.ok && a.reason === "rate_limited"),
    ).toBe(true);
  });

  test("the same address again and again is one address (until the first brake)", async () => {
    const deps = { brakes: brakes(), visitor: visitor("203.0.113.10") };
    const five = ["a", "b", "c", "d", "e"].map((n) => `${n}@x.com`);
    for (let round = 0; round < 4; round++) {
      for (const email of five) {
        expect((await run(body({ email }), { deps })).result.ok).toBe(true);
      }
    }
    // 20 checks, and the 21st is the first brake's, with an address she knows.
    expect((await run(body({ email: five[0] }), { deps })).result).toEqual(
      RATE_LIMITED,
    );
  });

  test("an address in other letters is the same address", async () => {
    const deps = { brakes: brakes(), visitor: visitor("203.0.113.11") };
    for (const email of [
      "a@x.com",
      "b@x.com",
      "c@x.com",
      "d@x.com",
      "E@x.com",
    ]) {
      expect((await run(body({ email }), { deps })).result.ok).toBe(true);
    }
    expect((await run(body({ email: "e@X.COM" }), { deps })).result.ok).toBe(
      true,
    );
  });

  test("the addresses a caller used leave with the window", async () => {
    let t = 0;
    const deps = { brakes: brakes(() => t), visitor: visitor("203.0.113.12") };
    for (let i = 0; i < 5; i++) {
      expect(
        (await run(body({ email: `person${i}@x.com` }), { deps })).result.ok,
      ).toBe(true);
    }
    expect((await run(body({ email: "new@x.com" }), { deps })).result).toEqual(
      RATE_LIMITED,
    );
    t = 10 * 60_000 + 1;
    expect((await run(body({ email: "new@x.com" }), { deps })).result.ok).toBe(
      true,
    );
  });

  test("the first brake leaves with the window too", async () => {
    let t = 0;
    const deps = { brakes: brakes(() => t), visitor: visitor("203.0.113.13") };
    for (let i = 0; i < 20; i++) await run(body(), { deps });
    expect((await run(body(), { deps })).result).toEqual(RATE_LIMITED);
    t = 10 * 60_000 + 1;
    expect((await run(body(), { deps })).result.ok).toBe(true);
  });

  test("another caller is not limited by the first one's checks or addresses", async () => {
    const shared = brakes();
    for (let i = 0; i < 25; i++) {
      await run(body({ email: `person${i}@x.com` }), {
        deps: { brakes: shared, visitor: visitor("203.0.113.14") },
      });
    }
    const { result } = await run(body({ email: "person0@x.com" }), {
      deps: { brakes: shared, visitor: visitor("203.0.113.15") },
    });
    expect(result.ok).toBe(true);
  });

  test("never per address: one address from many callers is never limited", async () => {
    const shared = brakes();
    for (let i = 0; i < 100; i++) {
      const { result } = await run(body({ email: "client@x.com" }), {
        deps: { brakes: shared, visitor: visitor(`198.51.100.${i}`) },
      });
      expect(result.ok).toBe(true);
    }
  });

  test("an IPv6 caller is its /64: another machine of the same prefix shares the budget", async () => {
    const shared = brakes();
    for (let i = 0; i < 5; i++) {
      const ip = `2001:db8:1:2:${i}::1`;
      expect(
        (
          await run(body({ email: `person${i}@x.com` }), {
            deps: { brakes: shared, visitor: visitor(ip) },
          })
        ).result.ok,
      ).toBe(true);
    }
    const sameHousehold = await run(body({ email: "person5@x.com" }), {
      deps: { brakes: shared, visitor: visitor("2001:db8:1:2:ffff::9") },
    });
    expect(sameHousehold.result).toEqual(RATE_LIMITED);
    const another = await run(body({ email: "person5@x.com" }), {
      deps: { brakes: shared, visitor: visitor("2001:db8:1:3::1") },
    });
    expect(another.result.ok).toBe(true);
  });

  test("an IPv4 address and the same one mapped into IPv6 are one caller", async () => {
    const shared = brakes();
    for (let i = 0; i < 5; i++) {
      await run(body({ email: `person${i}@x.com` }), {
        deps: { brakes: shared, visitor: visitor("203.0.113.16") },
      });
    }
    const { result } = await run(body({ email: "person5@x.com" }), {
      deps: { brakes: shared, visitor: visitor("::ffff:203.0.113.16") },
    });
    expect(result).toEqual(RATE_LIMITED);
  });

  test("with no address to count by, or a malformed one, nothing is limited", async () => {
    for (const ip of [null, "not an address"]) {
      const deps = { brakes: brakes(), visitor: visitor(ip) };
      for (let i = 0; i < 30; i++) {
        expect(
          (await run(body({ email: `person${i}@x.com` }), { deps })).result.ok,
        ).toBe(true);
      }
    }
  });

  test("the memory of the second brake is bounded", () => {
    const small = createPreviewBrakes({ maxCallers: 3 });
    for (let i = 0; i < 50; i++) small.allow(`caller-${i}`, `p${i}@x.com`);
    expect(small.size()).toBeLessThanOrEqual(3);
    // The newest caller is still being counted.
    for (let i = 0; i < 4; i++) small.allow("newest", `n${i}@x.com`);
    expect(small.allow("newest", "n4@x.com")).toBe(true);
    expect(small.allow("newest", "n5@x.com")).toBe(false);
    expect(small.size()).toBeLessThanOrEqual(3);
  });

  test("a probe burns the first brake: the refused sixth address still spent a check", () => {
    const pair = createPreviewBrakes();
    for (let i = 0; i < 5; i++) pair.allow("c", `q${i}@x.com`);
    expect(pair.allow("c", "sixth@x.com")).toBe(false);
    // 5 checks and the refused one: 14 more bring the count to 20.
    for (let i = 0; i < 14; i++) expect(pair.allow("c", "q0@x.com")).toBe(true);
    expect(pair.allow("c", "q0@x.com")).toBe(false);
  });
});

describe("previewCoupon: the instance's own brakes are the ones in use", () => {
  // No `brakes` handed in: the module's own, which must keep their state from
  // one call to the next (a fresh set per call would limit nothing). Each test
  // has an address of its own, so they cannot meet.
  test("the 21st check from one caller is limited", async () => {
    const deps = { visitor: visitor(uniqueIp()) };
    for (let i = 0; i < 20; i++) {
      const { result } = await run(body(), { deps });
      expect({ i, ok: result.ok }).toEqual({ i, ok: true });
    }
    expect((await run(body(), { deps })).result).toEqual(RATE_LIMITED);
  });

  test("the 6th address from one caller is limited", async () => {
    const deps = { visitor: visitor(uniqueIp()) };
    for (let i = 0; i < 5; i++) {
      expect(
        (await run(body({ email: `person${i}@x.com` }), { deps })).result.ok,
      ).toBe(true);
    }
    expect(
      (await run(body({ email: "person5@x.com" }), { deps })).result,
    ).toEqual(RATE_LIMITED);
  });

  test("another caller is not affected", async () => {
    const first = { visitor: visitor(uniqueIp()) };
    for (let i = 0; i < 21; i++) await run(body(), { deps: first });
    const second = { visitor: visitor(uniqueIp()) };
    expect((await run(body(), { deps: second })).result.ok).toBe(true);
  });
});

describe("previewCoupon: the deadline", () => {
  const wait = (ms: number) =>
    new Promise((resolve) => setTimeout(resolve, ms));

  test("the limit is about three seconds", () => {
    expect(COUPON_PREVIEW_DEADLINE_MS).toBe(3000);
  });

  test("a judge that never answers: 'could not check', in time", async () => {
    const started = Date.now();
    const { result } = await run(body(), {
      deps: { deadlineMs: 20, judge: () => new Promise(() => {}) },
    });
    expect(result).toEqual(COULD_NOT_CHECK);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  test("a judge that answers late is not listened to", async () => {
    const { result } = await run(body(), {
      deps: {
        deadlineMs: 20,
        judge: async () => {
          await wait(80);
          return okVerdict();
        },
      },
    });
    expect(result).toEqual(COULD_NOT_CHECK);
  });

  test("a slow read before the judge: the judge is not started once the time is up", async () => {
    const fake = fakeCouponDb({
      coupons: [coupon()],
      service_tiers: [tier()],
    });
    // The settings read is the slow one; everything else is the fake's.
    const slowSettings = {
      select: () => ({
        eq: () => ({
          maybeSingle: async () => {
            await wait(80);
            return { data: null, error: null };
          },
        }),
      }),
    };
    const db = {
      from: (table: string) =>
        table === "app_settings" ? slowSettings : fake.db.from(table),
    } as unknown as typeof fake.db;
    const result = await previewCouponCore(body(), {
      db,
      now: NOW,
      deadlineMs: 20,
    });
    expect(result).toEqual(COULD_NOT_CHECK);
    // Let the slow read finish: the judge must not start behind the answer.
    await wait(160);
    expect(fake.log.some((q) => q.table === "coupons")).toBe(false);
  });

  test("a check inside the deadline is not cut short", async () => {
    const { result } = await run(body(), { deps: { deadlineMs: 2_000 } });
    expect(result.ok).toBe(true);
  });

  test("the timeout line in the log names nothing of the visitor", async () => {
    await run(body({ code: "SECRETCODE", email: "private@x.com" }), {
      deps: { deadlineMs: 10, judge: () => new Promise(() => {}) },
    });
    const logged = JSON.stringify(errors.mock.calls);
    expect(logged).toContain("ran out of time");
    expect(logged).not.toContain("SECRETCODE");
    expect(logged).not.toContain("private@x.com");
  });
});

/**
 * The comments of a TypeScript source removed, so a guard reads code and not
 * prose. Strings are kept as they are (a name in a string is what is looked
 * for), and a quote inside a comment cannot start one. Not a parser: it reads
 * the modules of this call, and the checks around it say it still reads them
 * (the control cases below, and the comments really gone).
 */
function withoutComments(source: string): string {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const c = source[i]!;
    const next = source[i + 1];
    if (c === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") i++;
    } else if (c === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end === -1 ? source.length : end + 2;
    } else if (c === '"' || c === "'" || c === "`") {
      out += c;
      i++;
      while (i < source.length && source[i] !== c) {
        if (source[i] === "\\") out += source[i++]!;
        out += source[i++] ?? "";
      }
      out += c;
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

describe("previewCoupon: it only reads", () => {
  const everything = (): CouponTables => ({
    coupons: [
      coupon({
        eligibility: { kind: "conditions", conditions: newClientConditions() },
        max_redemptions: 5,
      }),
    ],
    service_tiers: [tier()],
    app_settings: [
      paymentsRow({ fullPaymentDiscountPercent: 5, depositPercent: 50 }),
    ],
    coupon_redemptions: [
      { id: "r-1", coupon_id: "cp-1", booking_id: "b-1", email: "z@y.com" },
    ],
    bookings: [
      { id: "b-1", status: "confirmed", email: "z@y.com", contact_id: null },
    ],
    contacts: [],
    campaign_segments: [],
  });

  describe("the read-only facade", () => {
    const facade = () => {
      const { db, log } = fakeCouponDb(everything());
      return { facade: readOnlyDatabase(db), log };
    };

    test("select works, with its filters, as on the real database", async () => {
      const { facade: db, log } = facade();
      const { data, error } = await db
        .from("coupons")
        .select("id, code")
        .eq("code", "WELCOME10")
        .maybeSingle();
      expect(error).toBeNull();
      expect(data).toMatchObject({ code: "WELCOME10" });
      expect(log).toHaveLength(1);
    });

    test("every write and every function call throws, and runs nothing", () => {
      const { facade: db, log } = facade();
      expect(() => db.from("coupons").insert({ code: "X" })).toThrow(
        /read-only/,
      );
      expect(() => db.from("coupons").update({ active: false })).toThrow(
        /read-only/,
      );
      expect(() => db.from("coupons").upsert({ code: "X" })).toThrow(
        /read-only/,
      );
      expect(() => db.from("coupons").delete()).toThrow(/read-only/);
      expect(() => db.rpc("reserve_coupon", {})).toThrow(/read-only/);
      expect(() => db.schema("public")).toThrow(/read-only/);
      expect(() => (db as unknown as { storage: unknown }).storage).toThrow(
        /read-only/,
      );
      expect(log).toHaveLength(0);
    });

    test("it does not hang if somebody awaits it", async () => {
      const { facade: db } = facade();
      expect(await Promise.resolve(db)).toBe(db);
    });

    test("a judge that tries to write through the database it was given is stopped, and nothing changes", async () => {
      const tables = everything();
      const before = JSON.stringify(tables);
      const { db, log } = fakeCouponDb(tables);
      const result = await previewCouponCore(body(), {
        db,
        now: NOW,
        judge: async (_input, deps) => {
          deps.db!.from("coupons").insert({ code: "STOLEN" });
          return okVerdict();
        },
      });
      expect(result).toEqual(COULD_NOT_CHECK);
      expect(JSON.stringify(tables)).toBe(before);
      expect(log.some((q) => q.table === "coupons")).toBe(false);
    });
  });

  describe("the whole check, through the facade", () => {
    const contact: Row = {
      id: PERSON,
      email: ANA,
      preferred_language: "es",
      newsletter_subscribed: true,
      newsletter_unsubscribed_at: null,
    };
    const newClients = {
      language: "any",
      newsletter: null,
      services: [],
      lastBooking: null,
      neverBooked: true,
    };

    test("a coupon for a saved segment, with her real history", async () => {
      const row = coupon({
        eligibility: { kind: "segment", segmentId: SEGMENT },
      });
      const tables = {
        campaign_segments: [{ id: SEGMENT, conditions: newClients }],
        contacts: [contact],
        bookings: [] as Row[],
      };
      const fresh = await run(body(), {
        coupon: row,
        tables,
        facts: "real",
        online: 5,
      });
      expect(fresh.result).toMatchObject({ ok: true, source: "coupon" });
      expect(fresh.log.some((q) => q.table === "campaign_segments")).toBe(true);
      expect(fresh.log.some((q) => q.table === "contacts")).toBe(true);

      const returning = await run(body(), {
        coupon: row,
        tables: {
          ...tables,
          bookings: [
            {
              id: "old-1",
              status: "confirmed",
              email: ANA,
              contact_id: PERSON,
              service_id: SERVICE,
              date: "2026-10-01",
            },
          ],
        },
        facts: "real",
      });
      expect(returning.result).toEqual({
        ok: false,
        reason: "not_for_booking",
      });
    });

    test("a coupon with no limit on its uses, and one with a limit", async () => {
      const used = {
        coupon_redemptions: [
          { id: "r-9", coupon_id: "cp-1", booking_id: "b-9", email: "z@y.com" },
        ],
        bookings: [{ id: "b-9", status: "confirmed", email: "z@y.com" }],
      };
      const unlimited = await run(body(), {
        coupon: coupon({ max_redemptions: null }),
        tables: used,
      });
      expect(unlimited.result.ok).toBe(true);
      const limited = await run(body(), {
        coupon: coupon({ max_redemptions: 1 }),
        tables: used,
      });
      expect(limited.result).toEqual({ ok: false, reason: "invalid" });
    });

    test("with the settings row as the database holds it", async () => {
      const { result } = await run(body(), { online: 20 });
      expect(result).toMatchObject({
        ok: true,
        source: "online",
        chargeCents: 5_600,
        couponBeaten: true,
      });
    });
  });

  test("no table changes, and every query is a select", async () => {
    const before = JSON.stringify(everything());
    const tables = everything();
    const { db, log } = fakeCouponDb(tables);
    // The real facts loader and the real judge, over the fake.
    const result = await previewCouponCore(body(), {
      db,
      now: NOW,
      visitor: visitor(null, withClaim(null, BOOKING)),
    });
    expect(result.ok).toBe(true);
    expect(JSON.stringify(tables)).toBe(before);
    expect(log.length).toBeGreaterThan(0);
    for (const query of log) {
      const steps = query.chain.map((step) => step.name);
      expect(steps).toContain("select");
      for (const write of ["insert", "update", "upsert", "delete", "rpc"]) {
        expect(steps).not.toContain(write);
      }
    }
  });

  test("the answers are the same however many times it is asked (nothing is spent)", async () => {
    const tables = everything();
    const { db } = fakeCouponDb(tables);
    const deps = { db, now: NOW };
    const first = await previewCouponCore(body(), deps);
    const second = await previewCouponCore(body(), deps);
    expect(second).toEqual(first);
  });

  describe("the sources it runs", () => {
    const root = join(import.meta.dir, "..", "..", "..");
    // The action, this module, the judge, the loader of her history, the
    // rules and the reader of who may use a coupon: everything this call runs.
    const FILES = [
      "app/actions/coupon-preview.ts",
      "app/lib/coupons/preview.ts",
      "app/lib/coupons/validate.ts",
      "app/lib/coupons/facts.ts",
      "app/lib/coupons/rules.ts",
      "app/lib/coupons/eligibility.ts",
    ];
    const WRITE_CALL = /\.(insert|update|upsert|delete|rpc)\b/;
    const WRITE_INDEX = /["'](insert|update|upsert|delete|rpc)["']\s*\]/;
    const read = (file: string) => readFileSync(join(root, file), "utf8");

    test("the scan reads code and not prose (control cases)", () => {
      const sample = [
        "// db.insert(x) in a line comment",
        "/* db.update(x) in a block */",
        "const url = 'https://x.test/a'; db.upsert(y);",
        'db["rpc"]; const ok = "it\'s fine";',
        "// don't read this quote: db.delete(z)",
      ].join("\n");
      const code = withoutComments(sample);
      expect(code).not.toContain(".insert");
      expect(code).not.toContain(".update");
      expect(code).not.toContain(".delete");
      expect(WRITE_CALL.test(code)).toBe(true); // db.upsert(y)
      expect(code).toContain("https://x.test/a");
      expect(WRITE_INDEX.test(code)).toBe(true); // db["rpc"]
      expect(WRITE_CALL.test(withoutComments("db.insert (x)"))).toBe(true);
      expect(WRITE_CALL.test(withoutComments("db.updated_at"))).toBe(false);
    });

    test.each(FILES)(
      "%s: no write, no function call, in any spelling",
      (file) => {
        const source = read(file);
        const code = withoutComments(source);
        // The comments really are gone from what is scanned.
        expect(code).not.toContain("/**");
        expect(code.length).toBeLessThan(source.length);
        expect({ file, call: WRITE_CALL.exec(code)?.[0] ?? null }).toEqual({
          file,
          call: null,
        });
        expect({ file, index: WRITE_INDEX.exec(code)?.[0] ?? null }).toEqual({
          file,
          index: null,
        });
      },
    );
  });
});

describe("previewCoupon: the door", () => {
  const root = join(import.meta.dir, "..", "..", "..");
  const door = readFileSync(
    join(root, "app/actions/coupon-preview.ts"),
    "utf8",
  );
  const code = withoutComments(door);

  test("a server-action module: only async functions are exported", () => {
    expect(door.trimStart().startsWith('"use server"')).toBe(true);
    const exports = door.split("\n").filter((line) => /^export\b/.test(line));
    expect(exports).toEqual(["export async function previewCoupon("]);
  });

  test("it hands the core the visitor and nothing else (no deadline, no stand-ins)", () => {
    expect(code).toMatch(
      /previewCouponCore\(input, \{ visitor: await readVisitor\(\) \}\)/,
    );
    expect(code).not.toMatch(/deadlineMs|brakes|readSettings|judge\(|db\b/);
  });

  test("it takes one argument, from the browser, as unknown", () => {
    expect(code).toMatch(/previewCoupon\(\s*input: unknown,?\s*\)/);
  });

  test("it has no try of its own: the core never throws, so there is no dead catch", () => {
    expect(code).not.toMatch(/\btry\b|\bcatch\b/);
  });
});
