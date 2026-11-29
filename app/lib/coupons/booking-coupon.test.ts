import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { withClaim } from "@/lib/bookings/draft-claim";
import { createRateLimiter } from "@/lib/campaigns/rate-limit";
import type { BookingEventInput } from "@/lib/booking-events/types";
import {
  BOOKING_COUPON_CODE_MAX,
  BOOKING_COUPON_DEADLINE_MS,
  BOOKING_COUPON_LIMIT,
  setBookingCouponCore,
  setBookingCouponSchema,
  type SetBookingCouponDeps,
} from "./booking-coupon";
import { newClientConditions } from "./eligibility";
import type { BuyerFacts } from "./facts";
import {
  fakeAdminDb,
  type Answer,
  type Kind,
  type Row,
  type Tables,
} from "./fake-coupon-admin-db";
import { publicReasonOf } from "./rules";
import type {
  CouponRejection,
  CouponVerdict,
  SetBookingCouponReason,
  SetBookingCouponResult,
} from "./types";
import type { JudgeInput } from "./validate";

/**
 * `setBookingCoupon` run for real over `fakeAdminDb`, which KEEPS what is
 * written (and knows `delete`, which this module must never call), so the
 * tests look at the tables afterwards and not only at the shape of a call. The judge is the real one except where a
 * test needs a verdict it would not give; nothing here mocks a module, every
 * dependency is handed in (which is also how the code is built).
 *
 * The coupons migration was applied to the live database on 2026-11-28, and
 * read back there: `bookings.coupon_id` exists with its foreign key, and the
 * `bookings(status)` embed resolves through the real relation. What the fake
 * still cannot show, because nothing there has been written by a test: that
 * the conditional update really returns the rows it matched.
 */

// The claim cookie is signed with a server secret; the tests have no keys.
process.env.BOOKING_CLAIM_SECRET ??= "test-booking-claim-secret";

const NOW = new Date("2026-12-01T10:00:00Z");
const SERVICE = "manual-therapies";
const TIER = "11111111-1111-4111-8111-111111111111";
const BOOKING = "00000000-0000-4000-8000-0000000000aa";
const OTHER_BOOKING = "00000000-0000-4000-8000-0000000000bb";
const COUPON_A = "c0000000-0000-4000-8000-00000000000a";
const COUPON_B = "c0000000-0000-4000-8000-00000000000b";
const PERSON = "6f1c2a3e-1111-4222-8333-444455556662";
const ANA = "ana@x.com";

let errors: ReturnType<typeof spyOn>;
beforeEach(() => {
  errors = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => errors.mockRestore());

const couponA = (extra: Row = {}): Row => ({
  id: COUPON_A,
  code: "WELCOME10",
  name: "Internal: never public",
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

const couponB = (extra: Row = {}): Row =>
  couponA({
    id: COUPON_B,
    code: "SPRING5",
    discount_type: "fixed",
    discount_value: 500,
    ...extra,
  });

/** The booking as the public form leaves it: waiting for the bank. */
const pending = (extra: Row = {}): Row => ({
  id: BOOKING,
  status: "pending",
  payment_status: "pending",
  amount_paid_eur: null,
  email: ANA,
  tier_id: TIER,
  service_id: SERVICE,
  // What the checkout wrote when it opened an order: a price that is NOT the
  // list price. The coupon is judged on the tier's, never on this.
  price_eur: 63,
  ...extra,
});

/** A use of a coupon, as `reserve_coupon` writes it. */
const usage = (couponId: string, bookingId: string, extra: Row = {}): Row => ({
  id: `r-${couponId}-${bookingId}`,
  coupon_id: couponId,
  booking_id: bookingId,
  email: ANA,
  contact_id: null,
  code: couponId === COUPON_A ? "WELCOME10" : "SPRING5",
  list_cents: 7000,
  discount_cents: 700,
  final_cents: 6300,
  ...extra,
});

const buyer = (bookingsCount = 0): BuyerFacts => ({
  contactId: PERSON,
  facts: {
    language: "es",
    newsletter: false,
    serviceIds: [],
    bookingsCount,
    lastBookingDate: null,
  },
});

const payments = (percent: number): Row => ({
  key: "payments",
  value: { fullPaymentDiscountPercent: percent, depositPercent: 50 },
});

const baseTables = (): Tables => ({
  bookings: [pending()],
  service_tiers: [
    {
      id: TIER,
      service_id: SERVICE,
      price_eur: 70,
      price_center_eur: 80,
      active: true,
    },
  ],
  coupons: [couponA(), couponB()],
  coupon_redemptions: [],
  campaign_segments: [],
  app_settings: [],
});

const claimed = (id = BOOKING) => withClaim(null, id);
let ipSeq = 0;
/** An address no other test uses, so the instance's own brake stays out of the way. */
const uniqueIp = () => `198.19.${(++ipSeq >> 8) & 255}.${ipSeq & 255}`;

type Setup = {
  tables?: Partial<Tables>;
  claims?: string | null;
  ip?: string | null;
  answer?: (
    table: string,
    kind: Kind,
    chain: { name: string; args: unknown[] }[],
  ) => Answer | undefined | Promise<Answer | undefined>;
  deps?: SetBookingCouponDeps;
};

async function run(raw: unknown, setup: Setup = {}) {
  const tables = { ...baseTables(), ...setup.tables } as Tables;
  const admin = fakeAdminDb(tables, { answer: setup.answer });
  // A function of the database is never this module's to call: the use is the
  // checkout's (`reserve_coupon` takes it, `release_coupon_use` frees it).
  const rpcCalls: string[] = [];
  const db = {
    from: admin.db.from,
    rpc: async (name: string) => {
      rpcCalls.push(name);
      return { data: null, error: null };
    },
  } as unknown as typeof admin.db;
  const events: BookingEventInput[] = [];
  const kept: Promise<unknown>[] = [];
  const result = await setBookingCouponCore(raw, {
    visitor: {
      claims: setup.claims === undefined ? claimed() : setup.claims,
      ip: setup.ip === undefined ? uniqueIp() : setup.ip,
    },
    db,
    now: NOW,
    loadFacts: async () => buyer(),
    recordEvent: async (event) => {
      events.push(event);
    },
    keepAlive: (work) => void kept.push(work),
    ...setup.deps,
  });
  return {
    result,
    tables: admin.tables,
    log: admin.log,
    rpcCalls,
    events,
    kept,
    booking: () => admin.tables.bookings![0]!,
    uses: () => admin.tables.coupon_redemptions!,
  };
}

const body = (extra: Record<string, unknown> = {}) => ({
  bookingId: BOOKING,
  code: "WELCOME10",
  ...extra,
});

/** Every write the call made to the database, by table and verb. */
const writes = (log: { table: string; chain: { name: string }[] }[]) =>
  log
    .flatMap((query) =>
      query.chain
        .map((step) => step.name)
        .filter((name) =>
          ["insert", "update", "upsert", "delete", "rpc"].includes(name),
        )
        .map((name) => `${query.table}.${name}`),
    )
    .sort();

const NOT_OPEN: SetBookingCouponResult = { ok: false, reason: "not_open" };
const COULD_NOT_CHECK: SetBookingCouponResult = {
  ok: false,
  reason: "could_not_check",
};

const refusal = (reason: CouponRejection): CouponVerdict => ({
  ok: false,
  reason,
  publicReason: publicReasonOf(reason),
});

describe("setBookingCoupon: apply", () => {
  test("a coupon that works: the booking carries it, nothing else is written, the history says so", async () => {
    const { result, booking, uses, events, log } = await run(body());
    expect(result).toEqual({ ok: true, applied: true });
    expect(booking().coupon_id).toBe(COUPON_A);
    // The price is the checkout's to write: this never touches it.
    expect(booking().price_eur).toBe(63);
    expect(booking().status).toBe("pending");
    // The use is reserved by the checkout, not here.
    expect(uses()).toEqual([]);
    expect(writes(log)).toEqual(["bookings.update"]);
    expect(events).toEqual([
      {
        bookingId: BOOKING,
        channel: "system",
        event: "edited",
        actorRole: "anonymous",
        summary: "Cupón WELCOME10 aplicado",
        payload: { coupon: "WELCOME10", action: "applied" },
      },
    ]);
  });

  test("the code is normalised like everywhere else", async () => {
    const { result, booking } = await run(body({ code: "  welcome10 " }));
    expect(result).toEqual({ ok: true, applied: true });
    expect(booking().coupon_id).toBe(COUPON_A);
  });

  test("applying the coupon she already has changes nothing: no write at all, and no second line", async () => {
    const { result, booking, uses, events, log } = await run(body(), {
      tables: {
        bookings: [pending({ coupon_id: COUPON_A })],
        coupon_redemptions: [usage(COUPON_A, BOOKING)],
      },
    });
    expect(result).toEqual({ ok: true, applied: true });
    expect(booking().coupon_id).toBe(COUPON_A);
    // Its use is kept: the checkout rewrites it with the final figures.
    expect(uses()).toHaveLength(1);
    expect(events).toEqual([]);
    expect(writes(log)).toEqual([]);
  });

  test("the judge is asked about the BOOKING's own data: the tier's price in cents, its service, its address, its id", async () => {
    const asked: JudgeInput[] = [];
    const facts: string[] = [];
    await run(body(), {
      tables: { app_settings: [payments(5)] },
      deps: {
        judge: async (input, deps) => {
          asked.push(input);
          const { judgeCoupon } = await import("./validate");
          return judgeCoupon(input, deps);
        },
        loadFacts: async (email) => {
          facts.push(email);
          return buyer();
        },
      },
    });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      code: "WELCOME10",
      serviceId: SERVICE,
      tierId: TIER,
      // 70 € in the TIER, not the 63 € the booking says.
      listCents: 7000,
      onlineDiscountPercent: 5,
      email: ANA,
      bookingId: BOOKING,
    });
  });

  test("a price that is a trap for floats is the cents the checkout charges", async () => {
    const asked: JudgeInput[] = [];
    await run(body(), {
      tables: {
        service_tiers: [
          {
            id: TIER,
            service_id: SERVICE,
            price_eur: "4.35",
            price_center_eur: 5,
            active: true,
          },
        ],
      },
      deps: {
        judge: async (input) => {
          asked.push(input);
          return refusal("not_found");
        },
      },
    });
    expect(asked[0]?.listCents).toBe(435);
  });

  test("with no web price the centre's is the price, as at the checkout", async () => {
    const asked: JudgeInput[] = [];
    await run(body(), {
      tables: {
        service_tiers: [
          {
            id: TIER,
            service_id: SERVICE,
            price_eur: null,
            price_center_eur: 80,
            active: true,
          },
        ],
      },
      deps: {
        judge: async (input) => {
          asked.push(input);
          return refusal("not_found");
        },
      },
    });
    expect(asked[0]?.listCents).toBe(8000);
  });

  test("the address judged is the booking's: a coupon for new clients is not given to a returning client by what anybody sends", async () => {
    const forNew = couponA({
      eligibility: { kind: "conditions", conditions: newClientConditions() },
    });
    const seen: string[] = [];
    const { result, booking } = await run(body(), {
      tables: { coupons: [forNew] },
      deps: {
        loadFacts: async (email) => {
          seen.push(email);
          return email === ANA ? buyer(3) : buyer(0);
        },
      },
    });
    expect(result).toEqual({ ok: false, reason: "not_for_booking" });
    expect(seen).toEqual([ANA]);
    expect("coupon_id" in booking()).toBe(false);
  });
});

describe("setBookingCoupon: change", () => {
  test("another coupon replaces the first in `coupon_id` ONLY: every use stays, the checkout owns them", async () => {
    const { result, booking, uses, events } = await run(
      body({ code: "SPRING5" }),
      {
        tables: {
          bookings: [
            pending({ coupon_id: COUPON_A }),
            pending({ id: OTHER_BOOKING }),
          ],
          coupon_redemptions: [
            usage(COUPON_A, BOOKING),
            // Somebody else's use of the same coupon is nobody's to touch.
            usage(COUPON_A, OTHER_BOOKING),
          ],
        },
      },
    );
    expect(result).toEqual({ ok: true, applied: true });
    expect(booking().coupon_id).toBe(COUPON_B);
    // Her old use is still there: an order open at the bank may have been
    // priced with it, and the next checkout replaces it (`reserve_coupon`).
    expect(uses().map((u) => u.booking_id)).toEqual([BOOKING, OTHER_BOOKING]);
    expect(events.map((e) => e.summary)).toEqual(["Cupón SPRING5 aplicado"]);
  });

  test("the swap A to B changes `coupon_id` and nothing else in the world", async () => {
    const tables: Tables = {
      ...baseTables(),
      bookings: [
        pending({ coupon_id: COUPON_A }),
        pending({ id: OTHER_BOOKING, coupon_id: COUPON_A }),
      ],
      coupon_redemptions: [
        usage(COUPON_A, BOOKING),
        usage(COUPON_A, OTHER_BOOKING),
      ],
    };
    const expected = structuredClone(tables);
    expected.bookings![0]!.coupon_id = COUPON_B;
    const admin = fakeAdminDb(tables);
    const events: BookingEventInput[] = [];
    const result = await setBookingCouponCore(body({ code: "SPRING5" }), {
      visitor: { claims: claimed(), ip: null },
      db: admin.db,
      now: NOW,
      loadFacts: async () => buyer(),
      recordEvent: async (event) => {
        events.push(event);
      },
    });
    expect(result).toEqual({ ok: true, applied: true });
    // Every table, every row, every other column: as it was.
    expect(admin.tables).toEqual(expected);
    expect(writes(admin.log)).toEqual(["bookings.update"]);
    const update = admin.log.find((q) =>
      q.chain.some((step) => step.name === "update"),
    )!;
    expect(update.chain.find((step) => step.name === "update")!.args).toEqual([
      { coupon_id: COUPON_B },
    ]);
  });

  test("a refused replacement leaves the coupon she had, and its use", async () => {
    const { result, booking, uses, events } = await run(
      body({ code: "NOPE" }),
      {
        tables: {
          bookings: [pending({ coupon_id: COUPON_A })],
          coupon_redemptions: [usage(COUPON_A, BOOKING)],
        },
      },
    );
    expect(result).toEqual({ ok: false, reason: "invalid" });
    expect(booking().coupon_id).toBe(COUPON_A);
    expect(uses()).toHaveLength(1);
    expect(events).toEqual([]);
  });
});

describe("setBookingCoupon never calls a function of the database", () => {
  test("not to reserve a use, and above all not to free one: apply, swap, remove and a coupon the online discount beats", async () => {
    const withCoupon = { bookings: [pending({ coupon_id: COUPON_A })] };
    const cases: [string, Parameters<typeof run>[0], Setup][] = [
      ["apply", body({ code: "WELCOME10" }), {}],
      [
        "swap",
        body({ code: "SPRING5" }),
        {
          tables: {
            ...withCoupon,
            coupon_redemptions: [usage(COUPON_A, BOOKING)],
          },
        },
      ],
      [
        "remove",
        body({ code: null }),
        {
          tables: {
            ...withCoupon,
            coupon_redemptions: [usage(COUPON_A, BOOKING)],
          },
        },
      ],
      [
        "beaten",
        body({ code: "WELCOME10" }),
        {
          tables: {
            ...withCoupon,
            app_settings: [payments(30)],
            coupon_redemptions: [usage(COUPON_A, BOOKING)],
          },
        },
      ],
    ];
    for (const [label, raw, setup] of cases) {
      const { rpcCalls, uses } = await run(raw, setup);
      expect({ label, rpcCalls }).toEqual({ label, rpcCalls: [] });
      // And the use it found is still there.
      if (setup.tables?.coupon_redemptions) {
        expect({ label, uses: uses().length }).toEqual({ label, uses: 1 });
      }
    }
  });
});

describe("setBookingCoupon: remove", () => {
  test("null takes the coupon off and says so in the history; its use stays, the checkout owns it", async () => {
    const { result, booking, uses, events } = await run(body({ code: null }), {
      tables: {
        bookings: [
          pending({ coupon_id: COUPON_A }),
          pending({ id: OTHER_BOOKING }),
        ],
        coupon_redemptions: [
          usage(COUPON_A, BOOKING),
          usage(COUPON_A, OTHER_BOOKING),
        ],
      },
    });
    expect(result).toEqual({ ok: true, applied: false });
    expect(booking().coupon_id).toBeNull();
    expect(uses().map((u) => u.booking_id)).toEqual([BOOKING, OTHER_BOOKING]);
    expect(events).toEqual([
      {
        bookingId: BOOKING,
        channel: "system",
        event: "edited",
        actorRole: "anonymous",
        summary: "Cupón WELCOME10 quitado",
        payload: { coupon: "WELCOME10", action: "removed" },
      },
    ]);
    expect(booking().price_eur).toBe(63);
  });

  test("removing judges nothing: the judge is never asked, and no tier or setting is read", async () => {
    const { result, log } = await run(body({ code: null }), {
      tables: {
        bookings: [pending({ coupon_id: COUPON_A })],
        coupon_redemptions: [usage(COUPON_A, BOOKING)],
      },
      deps: {
        judge: async () => {
          throw new Error("removing does not judge");
        },
      },
    });
    expect(result).toEqual({ ok: true, applied: false });
    expect(log.map((q) => q.table)).not.toContain("service_tiers");
    expect(log.map((q) => q.table)).not.toContain("app_settings");
  });

  test("removing when there is nothing to remove succeeds with no write and no history", async () => {
    const first = await run(body({ code: null }));
    expect(first.result).toEqual({ ok: true, applied: false });
    expect(first.events).toEqual([]);
    expect(first.uses()).toEqual([]);
    expect(writes(first.log)).toEqual([]);
  });
});

describe("setBookingCoupon: the online discount wins", () => {
  test("a valid coupon beaten by a bigger online discount is not attached, and says so", async () => {
    const { result, booking, uses, events } = await run(body(), {
      tables: { app_settings: [payments(20)] },
    });
    expect(result).toEqual({ ok: true, applied: false });
    expect(booking().coupon_id ?? null).toBeNull();
    expect(uses()).toEqual([]);
    expect(events).toEqual([]);
  });

  test("and the coupon she had is taken off; its use stays for the checkout", async () => {
    const { result, booking, uses, events } = await run(
      body({ code: "SPRING5" }),
      {
        tables: {
          app_settings: [payments(20)],
          bookings: [pending({ coupon_id: COUPON_A })],
          coupon_redemptions: [usage(COUPON_A, BOOKING)],
        },
      },
    );
    expect(result).toEqual({ ok: true, applied: false });
    expect(booking().coupon_id).toBeNull();
    expect(uses()).toHaveLength(1);
    expect(events.map((e) => e.summary)).toEqual(["Cupón WELCOME10 quitado"]);
  });

  test("a tie goes to the online discount too", async () => {
    const { result } = await run(body(), {
      tables: { app_settings: [payments(10)] },
    });
    expect(result).toEqual({ ok: true, applied: false });
  });
});

describe("setBookingCoupon: it never deletes a use, in any branch", () => {
  // An order already open at the bank was priced with the coupon, and the
  // notification of a payment is judged against the booking's price alone:
  // freeing the use here would let the discounted payment land with no use
  // counted (and, repeated, get round `max_per_client`). The row is the
  // checkout's: it replaces it on a swap and deletes it when it opens an order
  // for a booking that carries no coupon.
  const HELD = (): Tables["coupon_redemptions"] => [
    usage(COUPON_A, BOOKING),
    usage(COUPON_A, OTHER_BOOKING),
  ];
  const world = (over: Partial<Tables> = {}): Partial<Tables> => ({
    bookings: [
      pending({ coupon_id: COUPON_A }),
      pending({ id: OTHER_BOOKING, coupon_id: COUPON_A }),
    ],
    coupon_redemptions: HELD(),
    ...over,
  });

  const branches: [string, unknown, Partial<Tables>][] = [
    ["apply (a coupon from none)", body(), world({ bookings: [pending()] })],
    ["apply (the same coupon again)", body(), world()],
    ["swap A to B", body({ code: "SPRING5" }), world()],
    ["remove", body({ code: null }), world()],
    [
      "beaten by the online discount",
      body({ code: "SPRING5" }),
      world({ app_settings: [payments(20)] }),
    ],
    ["refused", body({ code: "NOPE" }), world()],
  ];

  test.each(branches)(
    "%s: no `delete` anywhere, and the uses are exactly as they were",
    async (_name, request, tables) => {
      const before = JSON.stringify(
        (tables.coupon_redemptions ?? []).map((u) => ({ ...u })),
      );
      const { log, uses } = await run(request, { tables });
      expect(JSON.stringify(uses())).toBe(before);
      for (const query of log) {
        const steps = query.chain.map((step) => step.name);
        expect(steps).not.toContain("delete");
        // And nothing at all is written to the table of uses: it is only ever
        // read (by the judge's counts).
        if (query.table === "coupon_redemptions") {
          expect(steps).toContain("select");
          for (const write of ["insert", "update", "upsert", "delete"]) {
            expect(steps).not.toContain(write);
          }
        }
      }
    },
  );

  test("even when the booking was paid in between and the call is refused", async () => {
    const tables: Tables = { ...baseTables(), ...world() } as Tables;
    const admin = fakeAdminDb(tables, {
      answer: (table, kind) => {
        if (table === "bookings" && kind === "update") {
          Object.assign(tables.bookings![0]!, {
            status: "confirmed",
            payment_status: "paid",
          });
        }
        return undefined;
      },
    });
    const result = await setBookingCouponCore(body({ code: null }), {
      visitor: { claims: claimed(), ip: null },
      db: admin.db,
      now: NOW,
      recordEvent: async () => {},
    });
    expect(result).toEqual(NOT_OPEN);
    expect(admin.tables.coupon_redemptions).toHaveLength(2);
    expect(writes(admin.log)).toEqual(["bookings.update"]);
  });
});

describe("setBookingCoupon: the write is a compare-and-set", () => {
  /**
   * A call whose booking is changed by somebody else (another tab) just before
   * its write lands: `change` runs against the table, as the other call's
   * write would.
   */
  async function race(
    request: unknown,
    initial: Row,
    other: (booking: Row) => void,
    extra: Partial<Setup> = {},
  ) {
    const tables: Tables = {
      ...baseTables(),
      bookings: [initial],
      coupon_redemptions: [usage(COUPON_A, BOOKING)],
    };
    const events: BookingEventInput[] = [];
    let moved = false;
    const admin = fakeAdminDb(tables, {
      answer: (table, kind) => {
        if (table === "bookings" && kind === "update" && !moved) {
          moved = true;
          other(tables.bookings![0]!);
        }
        return undefined;
      },
    });
    const result = await setBookingCouponCore(request, {
      visitor: { claims: claimed(), ip: null },
      db: admin.db,
      now: NOW,
      loadFacts: async () => buyer(),
      recordEvent: async (event) => {
        events.push(event);
      },
      ...extra.deps,
    });
    return { result, tables: admin.tables, events, log: admin.log, moved };
  }

  test("the update asks for the value it read: `.eq` the previous coupon, or `.is(null)` when there was none", async () => {
    const swap = await run(body({ code: "SPRING5" }), {
      tables: { bookings: [pending({ coupon_id: COUPON_A })] },
    });
    const first = await run(body());
    const chainOf = (log: typeof swap.log) =>
      log
        .find((q) => q.chain.some((s) => s.name === "update"))!
        .chain.filter((s) => ["eq", "is", "in"].includes(s.name))
        .map(
          (s) => `${s.name}(${s.args.map((a) => JSON.stringify(a)).join(",")})`,
        );
    expect(chainOf(swap.log)).toEqual([
      `eq("id",${JSON.stringify(BOOKING)})`,
      'eq("status","pending")',
      'in("payment_status",["pending","failed"])',
      `eq("coupon_id",${JSON.stringify(COUPON_A)})`,
    ]);
    expect(chainOf(first.log)).toEqual([
      `eq("id",${JSON.stringify(BOOKING)})`,
      'eq("status","pending")',
      'in("payment_status",["pending","failed"])',
      'is("coupon_id",null)',
    ]);
  });

  test("another tab swapped the coupon between the read and the write: 'could not check', no history line, and the other call's value stands", async () => {
    const { result, tables, events, moved } = await race(
      body({ code: "SPRING5" }),
      pending({ coupon_id: COUPON_A }),
      (booking) => {
        booking.coupon_id = COUPON_B;
      },
    );
    expect(moved).toBe(true);
    expect(result).toEqual(COULD_NOT_CHECK);
    expect(tables.bookings![0]!.coupon_id).toBe(COUPON_B);
    expect(events).toEqual([]);
    expect(tables.coupon_redemptions).toHaveLength(1);
  });

  test("another tab applied a coupon to a booking that had none: the same", async () => {
    const { result, tables, events } = await race(
      body(),
      pending(),
      (booking) => {
        booking.coupon_id = COUPON_B;
      },
    );
    expect(result).toEqual(COULD_NOT_CHECK);
    expect(tables.bookings![0]!.coupon_id).toBe(COUPON_B);
    expect(events).toEqual([]);
  });

  test("another tab took the coupon off: removing is 'could not check' too, never a claim that this call did it", async () => {
    const { result, tables, events } = await race(
      body({ code: null }),
      pending({ coupon_id: COUPON_A }),
      (booking) => {
        booking.coupon_id = null;
      },
    );
    expect(result).toEqual(COULD_NOT_CHECK);
    expect(tables.bookings![0]!.coupon_id).toBeNull();
    expect(events).toEqual([]);
  });

  test("a lost race is told from a booking that is no longer open: that is 'not open'", async () => {
    for (const closed of [
      { status: "cancelled" },
      { status: "confirmed", payment_status: "paid" },
      { payment_status: "deposit_paid", amount_paid_eur: 63 },
    ]) {
      const { result, events } = await race(
        body({ code: "SPRING5" }),
        pending({ coupon_id: COUPON_A }),
        (booking) => {
          Object.assign(booking, closed);
        },
      );
      expect(result).toEqual(NOT_OPEN);
      expect(events).toEqual([]);
    }
  });

  test("a booking deleted in between is 'not open'", async () => {
    const tables: Tables = {
      ...baseTables(),
      bookings: [pending({ coupon_id: COUPON_A })],
    };
    let gone = false;
    const admin = fakeAdminDb(tables, {
      answer: (table, kind) => {
        if (table === "bookings" && kind === "update" && !gone) {
          gone = true;
          tables.bookings!.length = 0;
        }
        return undefined;
      },
    });
    const result = await setBookingCouponCore(body({ code: null }), {
      visitor: { claims: claimed(), ip: null },
      db: admin.db,
      now: NOW,
      recordEvent: async () => {},
    });
    expect(result).toEqual(NOT_OPEN);
  });

  test("the second read of a lost race failing is 'could not check'", async () => {
    let reads = 0;
    const tables: Tables = {
      ...baseTables(),
      bookings: [pending({ coupon_id: COUPON_A })],
    };
    const admin = fakeAdminDb(tables, {
      answer: (table, kind) => {
        if (table !== "bookings") return undefined;
        if (kind === "update") {
          tables.bookings![0]!.coupon_id = COUPON_B;
          return undefined;
        }
        reads += 1;
        // The first read is the call's own; the second is the re-read.
        return reads === 2
          ? { data: null, error: { message: "boom" } }
          : undefined;
      },
    });
    const events: BookingEventInput[] = [];
    const result = await setBookingCouponCore(body({ code: "SPRING5" }), {
      visitor: { claims: claimed(), ip: null },
      db: admin.db,
      now: NOW,
      loadFacts: async () => buyer(),
      recordEvent: async (event) => {
        events.push(event);
      },
    });
    expect(reads).toBe(2);
    expect(result).toEqual(COULD_NOT_CHECK);
    expect(events).toEqual([]);
  });

  test("a write the database refuses is 'could not check', with no history line", async () => {
    const { result, events, booking } = await run(body(), {
      answer: (table, kind) =>
        table === "bookings" && kind === "update"
          ? { data: null, error: { message: "boom" } }
          : undefined,
    });
    expect(result).toEqual(COULD_NOT_CHECK);
    expect(events).toEqual([]);
    expect("coupon_id" in booking()).toBe(false);
  });

  test("the call repeated after a timeout writes its history line once", async () => {
    const tables: Tables = { ...baseTables() };
    const events: BookingEventInput[] = [];
    const admin = fakeAdminDb(tables);
    const deps = {
      visitor: { claims: claimed(), ip: null },
      db: admin.db,
      now: NOW,
      loadFacts: async () => buyer(),
      recordEvent: async (event: BookingEventInput) => {
        events.push(event);
      },
    };
    expect(await setBookingCouponCore(body(), deps)).toEqual({
      ok: true,
      applied: true,
    });
    // The step did not hear the answer and asks again: nothing changes.
    expect(await setBookingCouponCore(body(), deps)).toEqual({
      ok: true,
      applied: true,
    });
    expect(events.map((e) => e.summary)).toEqual(["Cupón WELCOME10 aplicado"]);
    expect(writes(admin.log)).toEqual(["bookings.update"]);
  });
});

describe("setBookingCoupon: what the judge refuses", () => {
  const cases: [string, Setup, SetBookingCouponReason][] = [
    ["a code that does not exist", { tables: { coupons: [] } }, "invalid"],
    [
      "a coupon switched off",
      { tables: { coupons: [couponA({ active: false })] } },
      "invalid",
    ],
    [
      "a coupon that ended",
      { tables: { coupons: [couponA({ ends_at: "2026-11-30T00:00:00Z" })] } },
      "invalid",
    ],
    [
      "a coupon that is used up",
      {
        tables: {
          coupons: [couponA({ max_redemptions: 1 })],
          bookings: [
            pending(),
            pending({ id: OTHER_BOOKING, email: "z@x.com" }),
          ],
          coupon_redemptions: [
            usage(COUPON_A, OTHER_BOOKING, { email: "z@x.com" }),
          ],
        },
      },
      "invalid",
    ],
    [
      "a coupon for another treatment",
      { tables: { coupons: [couponA({ tier_ids: [OTHER_BOOKING] })] } },
      "not_for_treatment",
    ],
    [
      "a coupon that would leave less than 1 €",
      {
        tables: {
          coupons: [couponA({ discount_type: "fixed", discount_value: 6950 })],
        },
      },
      "not_for_treatment",
    ],
    [
      "a coupon she has already used",
      {
        tables: {
          bookings: [
            pending(),
            pending({ id: OTHER_BOOKING, status: "confirmed" }),
          ],
          coupon_redemptions: [usage(COUPON_A, OTHER_BOOKING)],
        },
      },
      "not_for_booking",
    ],
  ];

  test.each(cases)(
    "%s: the public reason, and nothing changes",
    async (_name, setup, reason) => {
      const run1 = await run(body(), setup);
      const snapshot = JSON.stringify(run1.tables);
      expect(run1.result).toEqual({ ok: false, reason });
      expect(writes(run1.log)).toEqual([]);
      expect(run1.events).toEqual([]);
      expect(JSON.stringify(run1.tables)).toBe(snapshot);
      expect("coupon_id" in run1.booking()).toBe(false);
    },
  );

  test.each([
    "not_found",
    "inactive",
    "not_started",
    "expired",
    "exhausted",
    "client_limit",
    "not_for_treatment",
    "below_minimum",
    "not_eligible",
    "eligibility_unreadable",
    "could_not_check",
  ] satisfies CouponRejection[])(
    "%s: only the public words leave",
    async (reason) => {
      const { result, log } = await run(body(), {
        deps: { judge: async () => refusal(reason) },
      });
      expect(result).toEqual({ ok: false, reason: publicReasonOf(reason) });
      expect(writes(log)).toEqual([]);
    },
  );

  test("a judge that throws is 'could not check', and nothing changes", async () => {
    const { result, log } = await run(body(), {
      deps: {
        judge: async () => {
          throw new Error("secret table name");
        },
      },
    });
    expect(result).toEqual(COULD_NOT_CHECK);
    expect(writes(log)).toEqual([]);
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  test("a coupon that does not add up (a price that is not the tier's) is 'could not check'", async () => {
    const { result, log } = await run(body(), {
      deps: {
        judge: async (): Promise<CouponVerdict> => ({
          ok: true,
          coupon: couponA() as never,
          charge: {
            chargeCents: 1,
            source: "coupon",
            couponDiscountCents: 1,
            onlineDiscountCents: 0,
            couponBeaten: false,
          },
        }),
      },
    });
    expect(result).toEqual(COULD_NOT_CHECK);
    expect(writes(log)).toEqual([]);
  });

  test("a tier that cannot be read, or is not the booking's service, is 'could not check'", async () => {
    for (const tables of [
      { service_tiers: [] },
      {
        service_tiers: [
          {
            id: TIER,
            service_id: "another-service",
            price_eur: 70,
            active: true,
          },
        ],
      },
      { service_tiers: [{ id: TIER, service_id: SERVICE, price_eur: 0 }] },
      { bookings: [pending({ tier_id: null })] },
    ]) {
      const { result, log } = await run(body(), { tables });
      expect(result).toEqual(COULD_NOT_CHECK);
      expect(writes(log)).toEqual([]);
    }
  });

  test("a database that does not answer is 'could not check'", async () => {
    for (const table of ["bookings", "service_tiers"]) {
      const { result, log } = await run(body(), {
        answer: (name) =>
          name === table
            ? { data: null, error: { message: "boom" } }
            : undefined,
      });
      expect(result).toEqual(COULD_NOT_CHECK);
      expect(writes(log)).toEqual([]);
    }
  });

  test("an unreadable settings row is no online discount at all", async () => {
    const { result, booking } = await run(body(), {
      tables: {
        app_settings: [
          { key: "payments", value: { fullPaymentDiscountPercent: "lots" } },
        ],
      },
    });
    expect(result).toEqual({ ok: true, applied: true });
    expect(booking().coupon_id).toBe(COUPON_A);
  });

  test("her own use does not count against her: a one-use coupon her booking already holds can be applied again", async () => {
    const { result, booking } = await run(body(), {
      tables: {
        coupons: [couponA({ max_redemptions: 1 })],
        bookings: [pending({ coupon_id: COUPON_A })],
        coupon_redemptions: [usage(COUPON_A, BOOKING)],
      },
    });
    expect(result).toEqual({ ok: true, applied: true });
    expect(booking().coupon_id).toBe(COUPON_A);
  });
});

describe("setBookingCoupon: only a booking that is still waiting for its payment, and only the browser's own", () => {
  const states: [string, Row][] = [
    ["cancelled", { status: "cancelled" }],
    ["confirmed at the desk", { status: "confirmed" }],
    ["confirmed and paid", { status: "confirmed", payment_status: "paid" }],
    ["paid", { payment_status: "paid" }],
    ["a deposit paid", { payment_status: "deposit_paid" }],
    ["refunded", { payment_status: "refunded" }],
    ["money held while still pending", { amount_paid_eur: 10 }],
    ["money held as text", { amount_paid_eur: "10.00" }],
    ["a draft", { status: "draft" }],
    ["completed", { status: "completed" }],
    ["no payment state at all", { payment_status: null }],
    ["a payment state nobody knows", { payment_status: "weird" }],
    ["no status", { status: null }],
  ];

  describe.each([
    ["applying", body()],
    ["removing", body({ code: null })],
  ])("%s", (_verb, request) => {
    test.each(states)(
      "%s: not open, and nothing is written",
      async (_name, over) => {
        const { result, log, events, tables } = await run(request, {
          tables: {
            bookings: [pending({ ...over, coupon_id: COUPON_A })],
            coupon_redemptions: [usage(COUPON_A, BOOKING)],
          },
        });
        expect(result).toEqual(NOT_OPEN);
        expect(writes(log)).toEqual([]);
        expect(events).toEqual([]);
        expect(tables.coupon_redemptions).toHaveLength(1);
        expect(tables.bookings![0]!.coupon_id).toBe(COUPON_A);
      },
    );

    test("a booking that is not there is not open", async () => {
      const { result } = await run(request, { tables: { bookings: [] } });
      expect(result).toEqual(NOT_OPEN);
    });

    test("a failed payment may try again", async () => {
      const { result } = await run(request, {
        tables: { bookings: [pending({ payment_status: "failed" })] },
      });
      expect(result.ok).toBe(true);
    });

    test("an id this browser holds no claim on: not open, and the database is never asked", async () => {
      for (const claims of [
        null,
        "",
        claimed(OTHER_BOOKING),
        `${BOOKING}.not-a-signature`,
        BOOKING,
        `${claimed(OTHER_BOOKING)},${BOOKING}`,
      ]) {
        const { result, log } = await run(request, { claims });
        expect(result).toEqual(NOT_OPEN);
        expect(log).toEqual([]);
      }
    });

    test("the claim is read in any case: the id in upper case is the same booking", async () => {
      const { result } = await run(
        { ...request, bookingId: BOOKING.toUpperCase() },
        {},
      );
      expect(result.ok).toBe(true);
    });
  });

  test("a booking paid between the read and the write: not open, and its use survives", async () => {
    let flipped = false;
    const tables: Tables = {
      ...baseTables(),
      bookings: [pending({ coupon_id: COUPON_A })],
      coupon_redemptions: [usage(COUPON_A, BOOKING)],
    };
    const events: BookingEventInput[] = [];
    const admin = fakeAdminDb(tables, {
      answer: (table, kind) => {
        if (table === "bookings" && kind === "update" && !flipped) {
          flipped = true;
          // The webhook gets in just before the write.
          Object.assign(tables.bookings![0]!, {
            status: "confirmed",
            payment_status: "paid",
            amount_paid_eur: 63,
          });
        }
        return undefined;
      },
    });
    const result = await setBookingCouponCore(body({ code: null }), {
      visitor: { claims: claimed(), ip: null },
      db: admin.db,
      now: NOW,
      recordEvent: async (event) => {
        events.push(event);
      },
    });
    expect(flipped).toBe(true);
    expect(result).toEqual(NOT_OPEN);
    expect(admin.tables.bookings![0]!.coupon_id).toBe(COUPON_A);
    // The delete has no condition of its own: it never ran.
    expect(admin.tables.coupon_redemptions).toHaveLength(1);
    expect(events).toEqual([]);
  });

  test("the same race while applying: nothing changes", async () => {
    let flipped = false;
    const tables: Tables = {
      ...baseTables(),
      bookings: [pending({ coupon_id: COUPON_A })],
      coupon_redemptions: [usage(COUPON_A, BOOKING)],
    };
    const admin = fakeAdminDb(tables, {
      answer: (table, kind) => {
        if (table === "bookings" && kind === "update" && !flipped) {
          flipped = true;
          Object.assign(tables.bookings![0]!, { status: "cancelled" });
        }
        return undefined;
      },
    });
    const result = await setBookingCouponCore(body({ code: "SPRING5" }), {
      visitor: { claims: claimed(), ip: null },
      db: admin.db,
      now: NOW,
      loadFacts: async () => buyer(),
      recordEvent: async () => {},
    });
    expect(result).toEqual(NOT_OPEN);
    expect(admin.tables.bookings![0]!.coupon_id).toBe(COUPON_A);
    expect(admin.tables.coupon_redemptions).toHaveLength(1);
  });
});

describe("setBookingCoupon: the input", () => {
  const INVALID: SetBookingCouponResult = {
    ok: false,
    reason: "invalid_request",
  };

  test.each([
    ["a price", { price: 1 }],
    ["a list price", { listCents: 1 }],
    ["an amount", { amount: 100 }],
    ["a discount", { discountCents: 6999 }],
    ["a session type", { tierId: TIER }],
    ["a service", { serviceId: SERVICE }],
    ["an address", { email: "someone@else.com" }],
    ["a status", { status: "pending" }],
    ["a coupon id", { couponId: COUPON_B }],
    ["an online discount", { onlineDiscountPercent: 99 }],
  ])("%s refuses the whole call, and nothing is read", async (_name, extra) => {
    const { result, log } = await run(body(extra));
    expect(result).toEqual(INVALID);
    expect(log).toEqual([]);
  });

  test.each([
    ["no booking", { code: "WELCOME10" }],
    ["no code at all", { bookingId: BOOKING }],
    ["an undefined code", { bookingId: BOOKING, code: undefined }],
    ["a booking that is not an id", { bookingId: "42", code: null }],
    ["a code that is not text", { bookingId: BOOKING, code: 7 }],
    ["a code that is a list", { bookingId: BOOKING, code: ["WELCOME10"] }],
    [
      "a code that is too long",
      { bookingId: BOOKING, code: "x".repeat(BOOKING_COUPON_CODE_MAX + 1) },
    ],
  ])("%s is not what the step sends", async (_name, raw) => {
    const { result, log } = await run(raw);
    expect(result).toEqual(INVALID);
    expect(log).toEqual([]);
  });

  test.each([null, undefined, "", 7, "WELCOME10", [BOOKING]])(
    "a body that is %p is refused",
    async (raw) => {
      expect((await run(raw)).result).toEqual(INVALID);
    },
  );

  test("the code may be anything up to the limit: the judge says it is not valid", async () => {
    for (const code of [
      "",
      "   ",
      "not a code",
      "x".repeat(BOOKING_COUPON_CODE_MAX),
    ]) {
      const { result, log } = await run(body({ code }));
      expect(result).toEqual({ ok: false, reason: "invalid" });
      expect(writes(log)).toEqual([]);
    }
  });

  test("the schema is the two keys, strict", () => {
    expect(Object.keys(setBookingCouponSchema.shape).sort()).toEqual([
      "bookingId",
      "code",
    ]);
  });
});

describe("setBookingCoupon: the brake, per caller", () => {
  test("20 calls in ten minutes from one caller, then 'rate_limited' with nothing read", async () => {
    expect(BOOKING_COUPON_LIMIT).toEqual({ max: 20, windowMs: 600_000 });
    const brake = createRateLimiter(BOOKING_COUPON_LIMIT);
    const ip = "203.0.113.9";
    for (let i = 0; i < BOOKING_COUPON_LIMIT.max; i++) {
      const { result } = await run(body({ code: null }), {
        ip,
        deps: { brake },
      });
      expect(result.ok).toBe(true);
    }
    const { result, log } = await run(body({ code: null }), {
      ip,
      deps: { brake },
    });
    expect(result).toEqual({ ok: false, reason: "rate_limited" });
    expect(log).toEqual([]);
    // Another caller is not held back by this one.
    const other = await run(body({ code: null }), {
      ip: "203.0.113.10",
      deps: { brake },
    });
    expect(other.result.ok).toBe(true);
  });

  test("it is the caller, never the address of the booking: the same booking from two callers has two budgets", async () => {
    const brake = createRateLimiter({ max: 1, windowMs: 60_000 });
    expect(
      (await run(body({ code: null }), { ip: "203.0.113.20", deps: { brake } }))
        .result.ok,
    ).toBe(true);
    expect(
      (await run(body({ code: null }), { ip: "203.0.113.20", deps: { brake } }))
        .result,
    ).toEqual({ ok: false, reason: "rate_limited" });
    expect(
      (await run(body({ code: null }), { ip: "203.0.113.21", deps: { brake } }))
        .result.ok,
    ).toBe(true);
  });

  test("an IPv6 caller is its whole /64", async () => {
    const brake = createRateLimiter({ max: 1, windowMs: 60_000 });
    expect(
      (
        await run(body({ code: null }), {
          ip: "2001:db8:1:2:aaaa::1",
          deps: { brake },
        })
      ).result.ok,
    ).toBe(true);
    expect(
      (
        await run(body({ code: null }), {
          ip: "2001:db8:1:2:bbbb::9",
          deps: { brake },
        })
      ).result,
    ).toEqual({ ok: false, reason: "rate_limited" });
  });

  test("a call for a booking that is not hers still spends the budget (a stranger probing ids burns her own), and a malformed one costs the database nothing and spends none", async () => {
    const brake = createRateLimiter({ max: 2, windowMs: 60_000 });
    const ip = "203.0.113.30";
    await run({ nope: 1 }, { ip, deps: { brake } });
    await run(body(), { ip, claims: null, deps: { brake } });
    await run(body(), { ip, claims: claimed(OTHER_BOOKING), deps: { brake } });
    expect((await run(body(), { ip, deps: { brake } })).result).toEqual({
      ok: false,
      reason: "rate_limited",
    });
  });

  test("with no address (no proxy) nothing is limited", async () => {
    const brake = createRateLimiter({ max: 1, windowMs: 60_000 });
    for (let i = 0; i < 3; i++) {
      expect(
        (await run(body({ code: null }), { ip: null, deps: { brake } })).result
          .ok,
      ).toBe(true);
    }
  });
});

describe("setBookingCoupon: the deadline", () => {
  const sleep = (ms: number) =>
    new Promise((resolve) => setTimeout(resolve, ms));

  test("the default is three seconds", () => {
    expect(BOOKING_COUPON_DEADLINE_MS).toBe(3000);
  });

  test("a read that never comes back: 'could not check' at the deadline, and NOTHING is written afterwards", async () => {
    const { result, tables, log, kept } = await run(body(), {
      deps: { deadlineMs: 20 },
      answer: async (table) => {
        if (table === "service_tiers") await sleep(80);
        return undefined;
      },
    });
    expect(result).toEqual(COULD_NOT_CHECK);
    // Let the late read finish: it must find the clock out and begin nothing.
    await sleep(150);
    expect(writes(log)).toEqual([]);
    expect(tables.bookings![0]!.coupon_id).toBeUndefined();
    // No write was begun, so there is nothing to keep alive.
    expect(kept).toEqual([]);
  });

  test("a write begun at the deadline is finished, and held open for the platform", async () => {
    const { result, tables, kept, events } = await run(body(), {
      deps: { deadlineMs: 30 },
      answer: async (table, kind) => {
        if (table === "bookings" && kind === "update") await sleep(80);
        return undefined;
      },
    });
    expect(result).toEqual(COULD_NOT_CHECK);
    expect(kept).toHaveLength(1);
    // It finishes by itself: the write was conditional and idempotent.
    await kept[0];
    expect(tables.bookings![0]!.coupon_id).toBe(COUPON_A);
    expect(events.map((e) => e.summary)).toEqual(["Cupón WELCOME10 aplicado"]);
  });

  test("a keeper that throws costs nothing", async () => {
    const { result } = await run(body(), {
      deps: {
        deadlineMs: 20,
        keepAlive: () => {
          throw new Error("not in a request");
        },
      },
      answer: async (table, kind) => {
        if (table === "bookings" && kind === "update") await sleep(60);
        return undefined;
      },
    });
    expect(result).toEqual(COULD_NOT_CHECK);
    await sleep(100);
  });
});

describe("setBookingCoupon: it never writes what is not its own", () => {
  test("a booking's price, status, payment and address are never in a write", async () => {
    const { log } = await run(body({ code: "SPRING5" }), {
      tables: {
        bookings: [pending({ coupon_id: COUPON_A })],
        coupon_redemptions: [usage(COUPON_A, BOOKING)],
      },
    });
    const updates = log
      .filter((q) => q.chain.some((s) => s.name === "update"))
      .map((q) => q.chain.find((s) => s.name === "update")!.args[0]);
    expect(updates).toEqual([{ coupon_id: COUPON_B }]);
  });

  test("the update is conditioned on the booking still being open, and on the coupon it read", async () => {
    const { log } = await run(body({ code: "SPRING5" }), {
      tables: {
        bookings: [pending({ coupon_id: COUPON_A })],
        coupon_redemptions: [usage(COUPON_A, BOOKING)],
      },
    });
    const conditions = log
      .filter(
        (q) =>
          q.table === "bookings" && q.chain.some((s) => s.name === "update"),
      )
      .map((q) =>
        q.chain
          .filter((s) => ["eq", "neq", "in", "is"].includes(s.name))
          .map(
            (s) =>
              `${s.name}(${s.args.map((a) => JSON.stringify(a)).join(",")})`,
          ),
      );
    expect(conditions).toEqual([
      [
        `eq("id",${JSON.stringify(BOOKING)})`,
        'eq("status","pending")',
        'in("payment_status",["pending","failed"])',
        `eq("coupon_id",${JSON.stringify(COUPON_A)})`,
      ],
    ]);
  });
});

/** The code without its comments and the text of its strings kept. */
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

describe("setBookingCoupon: the sources", () => {
  const root = join(import.meta.dir, "..", "..", "..");
  const read = (file: string) => readFileSync(join(root, file), "utf8");
  const WRITE_CALL = /\.(insert|update|upsert|delete|rpc)\b/;
  const WRITE_INDEX = /["'](insert|update|upsert|delete|rpc)["']\s*\]/;

  test("the judge's side only reads: no write, no function call, in any spelling", () => {
    for (const file of [
      "app/lib/coupons/booking-judge.ts",
      "app/lib/coupons/validate.ts",
      "app/lib/coupons/facts.ts",
      "app/lib/coupons/rules.ts",
      "app/lib/coupons/eligibility.ts",
    ]) {
      const code = withoutComments(read(file));
      expect({ file, call: WRITE_CALL.exec(code)?.[0] ?? null }).toEqual({
        file,
        call: null,
      });
      expect({ file, index: WRITE_INDEX.exec(code)?.[0] ?? null }).toEqual({
        file,
        index: null,
      });
    }
  });

  test("the module writes exactly ONE thing: the booking's coupon, as a compare-and-set; it never touches the table of uses", () => {
    const code = withoutComments(read("app/lib/coupons/booking-coupon.ts"));
    expect(code.match(/\.update\(/g)).toHaveLength(1);
    expect(code).toMatch(/\.update\(\{ coupon_id: next \}\)/);
    // The compare-and-set: the value it read, or null.
    expect(code).toContain('open.is("coupon_id", null)');
    expect(code).toContain('open.eq("coupon_id", previous)');
    // No delete, no insert, no function of the database, in any spelling; and
    // the table of uses is not even named.
    for (const verb of ["delete", "insert", "upsert", "rpc"]) {
      expect(code).not.toMatch(new RegExp(`\\.${verb}\\b`));
    }
    expect(code).not.toMatch(WRITE_INDEX);
    expect(code).not.toContain("coupon_redemptions");
    // Never the price: the checkout writes it.
    expect(code).not.toMatch(/\.update\([^)]*price/);
    // By claim, not by `bookingAccess`: a guest has no account.
    expect(code).toContain("holdsClaim(");
    expect(code).not.toContain("bookingAccess(");
  });

  test("the answer types are in `types.ts`, which the browser can import: no server module comes with them", () => {
    const types = read("app/lib/coupons/types.ts");
    expect(types).toContain("export type SetBookingCouponReason");
    expect(types).toContain("export type SetBookingCouponResult");
    expect(types).toContain("export type ConfirmCouponRefused");
    // Types only, and only type imports: nothing that reaches `next/server`.
    expect(withoutComments(types)).not.toMatch(/^import (?!type )/m);
    const code = withoutComments(read("app/lib/coupons/booking-coupon.ts"));
    expect(code).not.toMatch(/export type SetBookingCoupon(Reason|Result)\b/);
    expect(withoutComments(read("app/actions/booking-coupon.ts"))).toContain(
      'from "@/lib/coupons/types"',
    );
  });

  test("the door is a server action: only an async function is exported, the visitor is all it hands over", () => {
    const door = read("app/actions/booking-coupon.ts");
    const code = withoutComments(door);
    expect(door.trimStart().startsWith('"use server"')).toBe(true);
    expect(door.split("\n").filter((line) => /^export\b/.test(line))).toEqual([
      "export async function setBookingCoupon(",
    ]);
    expect(code).toMatch(
      /setBookingCouponCore\(input, \{ visitor: await readVisitor\(\) \}\)/,
    );
    expect(code).not.toMatch(/deadlineMs|brake|judge\(|keepAlive|\bdb\b/);
    expect(code).toMatch(/setBookingCoupon\(\s*input: unknown,?\s*\)/);
    expect(code).not.toMatch(/\btry\b|\bcatch\b/);
  });
});
