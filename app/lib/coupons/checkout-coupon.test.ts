import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { createRateLimiter } from "@/lib/campaigns/rate-limit";
import type { FakeDbClient, Step } from "@/lib/campaigns/fake-db";
import type { CouponDecision } from "./booking-judge";
import {
  CHANGED,
  CHECKOUT_COUPON_LIMIT,
  COUPON_UNAVAILABLE,
  TRY_AGAIN,
  couponHistory,
  forwardedIp,
  guardCoupon,
  isMissingCouponColumn,
  lostWrite,
  RELEASE_GRACE_MS,
  releaseStaleUse,
  resolveCheckoutCoupon,
  scheduleStaleUseRelease,
  type CheckoutCoupon,
  type CouponGuard,
} from "./checkout-coupon";
import { newClientConditions } from "./eligibility";
import type { BuyerFacts } from "./facts";
import {
  fakeAdminDb,
  type Answer,
  type Kind,
  type Row,
  type Tables,
} from "./fake-coupon-admin-db";
import {
  releaseCouponUseStub,
  reserveCouponStub,
  type ReserveCouponAnswer,
  type ReserveCouponArgs,
} from "./fake-reserve-coupon";

/**
 * The coupon side of the checkout, run for real over `fakeAdminDb` (which KEEPS
 * what is written) and `reserveCouponStub` (the SQL of `reserve_coupon`, as the
 * committed migration reads), with the real judge. Nothing mocks a module:
 * every dependency is handed in, which is also how the code is built.
 *
 * The coupons migration was applied to the live database on 2026-11-28, and
 * read back there: `bookings.coupon_id` exists with its foreign key, and the
 * SDK hands back a bare string for a text-returning function (an inert
 * `reserve_coupon` answered `{"data":"not_found"}`, as assumed here). What the
 * fakes still cannot show, because nothing there has been written by a test:
 * that the conditional update returns the rows it matched through the real
 * PostgREST, the lock that serialises the last use, and the exact text of the
 * SDK's errors (the "no such column" shape below is the one read from the
 * live database on 2026-11-28, before the migration was applied).
 */

const NOW = new Date("2026-12-01T10:00:00Z");
const SERVICE = "manual-therapies";
const TIER = "11111111-1111-4111-8111-111111111111";
const BOOKING = "bbbbbbbb-0000-4000-8000-000000000001";
const OTHER_BOOKING = "bbbbbbbb-0000-4000-8000-000000000002";
const COUPON_A = "c0000000-0000-4000-8000-00000000000a";
const COUPON_B = "c0000000-0000-4000-8000-00000000000b";
const ANA = "ana@x.com";
const ORDER = "790098209516";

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

/** The booking as the form leaves it: waiting for the bank, an order already opened. */
const booking = (extra: Row = {}): Row => ({
  id: BOOKING,
  status: "pending",
  payment_status: "pending",
  amount_paid_eur: null,
  // Upper case on purpose: the address the judge and the function see is the
  // normalised one.
  email: "Ana@X.com",
  tier_id: TIER,
  service_id: SERVICE,
  coupon_id: COUPON_A,
  // What an earlier order of the checkout wrote: the DISCOUNTED price and its
  // order, which may still be open at the bank.
  price_eur: 63,
  stripe_session_id: ORDER,
  ...extra,
});

/** A use of a coupon, as `reserve_coupon` writes it. */
const usage = (bookingId: string, extra: Row = {}): Row => ({
  id: `use-${bookingId}`,
  coupon_id: COUPON_A,
  booking_id: bookingId,
  email: ANA,
  contact_id: null,
  code: "WELCOME10",
  list_cents: 7000,
  discount_cents: 700,
  final_cents: 6300,
  ...extra,
});

const payments = (percent: number): Row => ({
  key: "payments",
  value: { fullPaymentDiscountPercent: percent, depositPercent: 50 },
});

const baseTables = (): Tables => ({
  bookings: [booking()],
  coupons: [couponA()],
  coupon_redemptions: [],
  campaign_segments: [],
  app_settings: [payments(0)],
});

/** What the live database answers to a select of a column it does not have. */
const NO_COLUMN: Answer = {
  data: null,
  error: { code: "42703", message: "column bookings.coupon_id does not exist" },
};

const asked = (chain: Step[]) =>
  String(chain.find((step) => step.name === "select")?.args[0] ?? "");
/** The select of the coupon read of this module (the only one that names the column). */
const isCouponRead = (table: string, kind: Kind, chain: Step[]) =>
  table === "bookings" &&
  kind === "select" &&
  asked(chain).includes("coupon_id");

type Setup = {
  /** Answers the call instead of the table (an error, a throw, a race). */
  answer?: (
    table: string,
    kind: Kind,
    chain: Step[],
  ) => Answer | undefined | Promise<Answer | undefined>;
  /** What `reserve_coupon` says, instead of the stand-in of its SQL. */
  reserve?: (args: ReserveCouponArgs) => ReserveCouponAnswer;
  /** The stand-in for the function throws instead of answering. */
  reserveThrows?: boolean;
  /** What `release_coupon_use` says, instead of the stand-in of its SQL. */
  release?: () => ReserveCouponAnswer;
  /** A hook that runs when the release is called, before it decides (another tab). */
  beforeRelease?: () => void;
  releaseThrows?: boolean;
};

function setup(tables: Tables, options: Setup = {}) {
  const fake = fakeAdminDb(tables, { answer: options.answer });
  const reserve = options.reserve ?? reserveCouponStub(tables, () => NOW);
  const release = releaseCouponUseStub(tables);
  const calls: { name: string; args: unknown }[] = [];
  const db = {
    from: fake.db.from,
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      if (name === "release_coupon_use") {
        if (options.releaseThrows) throw new Error("connection reset");
        options.beforeRelease?.();
        return (options.release ?? (() => release(args as never)))();
      }
      if (options.reserveThrows) throw new Error("connection reset");
      return reserve(args as unknown as ReserveCouponArgs);
    },
  } as unknown as FakeDbClient;
  return { db, tables: fake.tables, log: fake.log, calls };
}

const input = (db: FakeDbClient, extra: Record<string, unknown> = {}) => ({
  db,
  bookingId: BOOKING,
  tierId: TIER,
  serviceId: SERVICE,
  priceEur: 70,
  ...extra,
});

/** Every update chain of the log, with the verb's argument. */
const updatesOf = (log: { table: string; chain: Step[] }[]) =>
  log
    .filter((q) => q.chain.some((step) => step.name === "update"))
    .map((q) => ({
      table: q.table,
      patch: q.chain.find((step) => step.name === "update")!.args[0],
      chain: q.chain,
    }));

describe("the database has no coupons yet: the checkout is what it always was", () => {
  const absent = (code: string | undefined, message: string): Setup => ({
    answer: (table, kind, chain) =>
      isCouponRead(table, kind, chain)
        ? { data: null, error: { code, message } as Answer["error"] }
        : undefined,
  });

  test.each([
    [
      "Postgres 42703, as PostgREST passes it",
      "42703",
      NO_COLUMN.error!.message,
    ],
    ["the schema cache's own answer", "PGRST204", "Could not find the column"],
    [
      "a layer that kept only the text",
      undefined,
      "column bookings.coupon_id does not exist",
    ],
    [
      "a wrapper that gave the error a code of its own and kept the text",
      "DATABASE_ERROR",
      "column bookings.coupon_id does not exist",
    ],
    [
      "a wrapper with its own code that says it could not find the column",
      "DATABASE_ERROR",
      "Could not find the 'coupon_id' column of 'bookings' in the schema cache",
    ],
  ])(
    "%s: no coupon feature, and no further query at all",
    async (_n, code, message) => {
      const t = setup(baseTables(), absent(code, message));
      const plan = await resolveCheckoutCoupon(input(t.db), { now: NOW });
      expect(plan).toEqual({
        kind: "go",
        guard: { kind: "none" },
        coupon: null,
      });
      // One query: the read that found the column missing. Nothing after it
      // names the column, reads a coupon, deletes a use or calls the function.
      expect(t.log).toHaveLength(1);
      expect(t.calls).toEqual([]);
      expect(t.tables.bookings![0]).toEqual(booking());
    },
  );

  test("any other failure of the read is `try_again` and no payment, never a guess", async () => {
    for (const failure of [
      {
        code: "57014",
        message: "canceling statement due to statement timeout",
      },
      { code: "42501", message: "permission denied for table bookings" },
      { code: "08006", message: "connection failure" },
      // A different column missing is not this column missing.
      { code: "XX000", message: "column bookings.email does not exist" },
      // A wrapper's own code with a text that is not about the column.
      { code: "DATABASE_ERROR", message: "connection terminated unexpectedly" },
      { message: "fetch failed" },
    ]) {
      const t = setup(baseTables(), {
        answer: (table, kind, chain) =>
          isCouponRead(table, kind, chain)
            ? { data: null, error: failure }
            : undefined,
      });
      const plan = await resolveCheckoutCoupon(input(t.db), { now: NOW });
      expect(plan).toMatchObject({
        kind: "stop",
        status: 503,
        body: { error: TRY_AGAIN, code: TRY_AGAIN },
      });
      expect(t.calls).toEqual([]);
    }
  });

  test("a read that throws is `try_again` too", async () => {
    const t = setup(baseTables(), {
      answer: (table, kind, chain) => {
        if (isCouponRead(table, kind, chain)) throw new Error("socket closed");
        return undefined;
      },
    });
    const plan = await resolveCheckoutCoupon(input(t.db), { now: NOW });
    expect(plan).toMatchObject({ kind: "stop", status: 503 });
  });

  test("isMissingCouponColumn reads the shapes it should and no others", () => {
    for (const missing of [
      NO_COLUMN.error,
      { code: "42703" },
      { code: "PGRST204", message: "x" },
      {
        message:
          "Could not find the 'coupon_id' column of 'bookings' in the schema cache",
      },
      { message: 'column "coupon_id" does not exist' },
      // The message decides, whatever the code: a layer in between may wrap
      // the error and give it a code of its own, or a different SQLSTATE.
      {
        code: "DATABASE_ERROR",
        message: "column bookings.coupon_id does not exist",
      },
      { code: "57014", message: "column bookings.coupon_id does not exist" },
      { code: "XX000", message: "Could not find the coupon_id column" },
      {
        error: "DATABASE_ERROR",
        message: "column bookings.coupon_id does not exist",
      },
    ]) {
      expect({ missing, is: isMissingCouponColumn(missing) }).toEqual({
        missing,
        is: true,
      });
    }
    for (const other of [
      null,
      undefined,
      "column bookings.coupon_id does not exist",
      {},
      {
        message: "relation public.coupon_redemptions does not exist",
        code: "42P01",
      },
      { message: 'relation "public.coupon_redemptions" does not exist' },
      { code: "23514", message: "check violation" },
      { code: "DATABASE_ERROR", message: "connection terminated" },
      // Names the column but says nothing is missing.
      { message: "permission denied for column coupon_id" },
      // Says something is missing but not this.
      { message: "column bookings.email does not exist" },
      { message: "timeout" },
    ]) {
      expect({ other, is: isMissingCouponColumn(other) }).toEqual({
        other,
        is: false,
      });
    }
  });
});

describe("the booking carries no coupon", () => {
  test("the ordinary price, conditioned on still carrying none; this call deletes nothing", async () => {
    const t = setup({
      ...baseTables(),
      bookings: [booking({ coupon_id: null })],
      // A leftover of an earlier order, or of a coupon she took off.
      coupon_redemptions: [usage(BOOKING)],
    });
    const plan = await resolveCheckoutCoupon(input(t.db), { now: NOW });
    expect(plan).toEqual({
      kind: "go",
      guard: { kind: "no_coupon" },
      coupon: null,
    });
    // The use keeps counting until the price is rewritten without it: the
    // route frees it AFTER its write (`releaseStaleUse`), never here.
    expect(t.tables.coupon_redemptions).toHaveLength(1);
    expect(t.calls).toEqual([]);
    expect(updatesOf(t.log)).toEqual([]);
  });

  test("a booking that is gone since the route read it changed: reload", async () => {
    const t = setup({ ...baseTables(), bookings: [] });
    const plan = await resolveCheckoutCoupon(input(t.db), { now: NOW });
    expect(plan).toMatchObject({
      kind: "stop",
      status: 409,
      body: { code: CHANGED },
    });
  });

  test("a coupon id that is not an id is not read as no coupon", async () => {
    for (const odd of [42, "", {}]) {
      const t = setup({
        ...baseTables(),
        bookings: [booking({ coupon_id: odd })],
      });
      const plan = await resolveCheckoutCoupon(input(t.db), { now: NOW });
      expect(plan).toMatchObject({ kind: "stop", status: 503 });
    }
  });
});

describe("a coupon that works", () => {
  test("its use is reserved with the judge's own six numbers, and the plan charges the same", async () => {
    const t = setup(baseTables());
    const plan = await resolveCheckoutCoupon(input(t.db), { now: NOW });
    expect(plan).toEqual({
      kind: "go",
      guard: { kind: "coupon", couponId: COUPON_A },
      coupon: {
        couponId: COUPON_A,
        code: "WELCOME10",
        listCents: 7000,
        discountCents: 700,
        chargeCents: 6300,
      },
    });
    expect(t.calls).toEqual([
      {
        name: "reserve_coupon",
        args: {
          p_coupon_id: COUPON_A,
          p_booking_id: BOOKING,
          // The booking's address, normalised, never what a request says.
          p_email: ANA,
          p_list_cents: 7000,
          p_discount_cents: 700,
          p_final_cents: 6300,
        },
      },
    ]);
    expect(t.tables.coupon_redemptions).toEqual([
      expect.objectContaining({
        coupon_id: COUPON_A,
        booking_id: BOOKING,
        email: ANA,
        list_cents: 7000,
        discount_cents: 700,
        final_cents: 6300,
      }),
    ]);
    // This call writes the use and nothing of the booking: the price and the
    // order are the route's one conditional write.
    expect(updatesOf(t.log)).toEqual([]);
    expect(t.tables.bookings![0]).toEqual(booking());
  });

  test("reserving again for the same booking replaces its use: a retry is not blocked by its own", async () => {
    const t = setup(
      {
        ...baseTables(),
        coupons: [couponA({ max_redemptions: 1 })],
        coupon_redemptions: [usage(BOOKING, { discount_cents: 100 })],
      },
      {},
    );
    const plan = await resolveCheckoutCoupon(input(t.db), { now: NOW });
    expect(plan.kind).toBe("go");
    expect(t.tables.coupon_redemptions).toHaveLength(1);
    expect(t.tables.coupon_redemptions![0]).toMatchObject({
      discount_cents: 700,
      final_cents: 6300,
    });
  });

  test("the price is the one the route handed over, in cents, however the table prints it", async () => {
    const t = setup(baseTables());
    const plan = await resolveCheckoutCoupon(
      input(t.db, { priceEur: "70.00" }),
      {
        now: NOW,
      },
    );
    expect(plan).toMatchObject({ kind: "go", coupon: { chargeCents: 6300 } });
  });
});

describe("a coupon that no longer works: taken off, nothing charged, nothing opened", () => {
  const settled = (t: ReturnType<typeof setup>) => {
    // An order opened earlier may still be open at the bank: nothing about
    // it moves, and its use keeps counting.
    expect(t.tables.bookings![0]).toMatchObject({
      coupon_id: null,
      price_eur: 63,
      stripe_session_id: ORDER,
      status: "pending",
      payment_status: "pending",
    });
    expect(t.tables.coupon_redemptions).toEqual([usage(BOOKING)]);
    const writes = updatesOf(t.log);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      table: "bookings",
      patch: { coupon_id: null },
    });
  };

  test.each([
    ["exhausted", "invalid"],
    ["inactive", "invalid"],
    ["expired", "invalid"],
    ["not_started", "invalid"],
    ["not_found", "invalid"],
    ["client_limit", "not_for_booking"],
    ["a word nobody knows", "could_not_check"],
  ])("`reserve_coupon` says %s: %s", async (word, reason) => {
    const t = setup(
      { ...baseTables(), coupon_redemptions: [usage(BOOKING)] },
      { reserve: () => ({ data: word, error: null }) },
    );
    const plan = await resolveCheckoutCoupon(input(t.db), { now: NOW });
    expect(plan).toEqual({
      kind: "stop",
      status: 409,
      body: {
        error: "Coupon is no longer available",
        code: COUPON_UNAVAILABLE,
        reason,
      },
    });
    expect(t.calls).toHaveLength(1);
    settled(t);
  });

  test("the detach is a compare-and-set on the coupon it read, for a booking still open", async () => {
    const t = setup(baseTables(), {
      reserve: () => ({ data: "exhausted", error: null }),
    });
    await resolveCheckoutCoupon(input(t.db), { now: NOW });
    const [write] = updatesOf(t.log);
    expect(write!.patch).toEqual({ coupon_id: null });
    expect(write!.chain.map((s) => [s.name, ...s.args])).toEqual([
      ["update", { coupon_id: null }],
      ["eq", "id", BOOKING],
      ["eq", "coupon_id", COUPON_A],
      ["eq", "status", "pending"],
      ["in", "payment_status", ["pending", "failed"]],
      ["select", "id"],
    ]);
  });

  test.each([
    ["switched off", { active: false }, "invalid"],
    ["over", { ends_at: "2026-11-30T00:00:00Z" }, "invalid"],
    ["not for this treatment", { tier_ids: [COUPON_B] }, "not_for_treatment"],
  ])(
    "the judge says it is %s, and the function is never asked",
    async (_n, extra, reason) => {
      const t = setup(
        {
          ...baseTables(),
          coupons: [couponA(extra)],
          coupon_redemptions: [usage(BOOKING)],
        },
        {},
      );
      const plan = await resolveCheckoutCoupon(input(t.db), { now: NOW });
      expect(plan).toMatchObject({
        kind: "stop",
        status: 409,
        body: { code: COUPON_UNAVAILABLE, reason },
      });
      expect(t.calls).toEqual([]);
      settled(t);
    },
  );

  test("a personal condition and the per-client limit both say 'not for this booking', and not which", async () => {
    const conditions = setup(
      {
        ...baseTables(),
        coupons: [
          couponA({
            eligibility: {
              kind: "conditions",
              conditions: newClientConditions(),
            },
          }),
        ],
        coupon_redemptions: [usage(BOOKING)],
      },
      {},
    );
    const veteran: BuyerFacts = {
      contactId: "6f1c2a3e-1111-4222-8333-444455556662",
      facts: {
        language: "es",
        newsletter: false,
        serviceIds: [],
        bookingsCount: 3,
        lastBookingDate: null,
      },
    };
    const first = await resolveCheckoutCoupon(input(conditions.db), {
      now: NOW,
      judge: { loadFacts: async () => veteran },
    });
    const limit = setup(
      {
        ...baseTables(),
        coupon_redemptions: [usage(BOOKING), usage(OTHER_BOOKING)],
        bookings: [booking(), booking({ id: OTHER_BOOKING, coupon_id: null })],
      },
      {},
    );
    const second = await resolveCheckoutCoupon(input(limit.db), { now: NOW });
    for (const plan of [first, second]) {
      expect(plan).toMatchObject({
        kind: "stop",
        status: 409,
        body: { code: COUPON_UNAVAILABLE, reason: "not_for_booking" },
      });
    }
  });

  test("a booking with no address, no service, or a coupon row that is gone: off, as 'could not check' or 'invalid'", async () => {
    const noAddress = setup({
      ...baseTables(),
      bookings: [booking({ email: null })],
    });
    expect(
      await resolveCheckoutCoupon(input(noAddress.db), { now: NOW }),
    ).toMatchObject({ status: 409, body: { reason: "could_not_check" } });
    expect(noAddress.calls).toEqual([]);

    const noService = setup(baseTables());
    expect(
      await resolveCheckoutCoupon(input(noService.db, { serviceId: null }), {
        now: NOW,
      }),
    ).toMatchObject({ status: 409, body: { reason: "could_not_check" } });

    const gone = setup({ ...baseTables(), coupons: [] });
    expect(
      await resolveCheckoutCoupon(input(gone.db), { now: NOW }),
    ).toMatchObject({ status: 409, body: { reason: "invalid" } });
    expect(gone.tables.bookings![0]).toMatchObject({ coupon_id: null });
  });

  test("another tab changed the coupon between the read and the detach: the step reloads, nothing is undone", async () => {
    const t = setup(
      { ...baseTables(), coupons: [couponA({ active: false })] },
      {
        answer: (table, kind) => {
          if (table === "bookings" && kind === "update") {
            t.tables.bookings![0]!.coupon_id = COUPON_B;
          }
          return undefined;
        },
      },
    );
    const plan = await resolveCheckoutCoupon(input(t.db), { now: NOW });
    expect(plan).toMatchObject({
      kind: "stop",
      status: 409,
      body: { code: CHANGED },
    });
    // The swap another tab made is still there.
    expect(t.tables.bookings![0]!.coupon_id).toBe(COUPON_B);
  });

  test("paid between the read and the detach: already paid, and the coupon is not touched", async () => {
    const t = setup(
      { ...baseTables(), coupons: [couponA({ active: false })] },
      {
        answer: (table, kind) => {
          if (table === "bookings" && kind === "update") {
            Object.assign(t.tables.bookings![0]!, {
              payment_status: "paid",
              amount_paid_eur: 63,
            });
          }
          return undefined;
        },
      },
    );
    const plan = await resolveCheckoutCoupon(input(t.db), { now: NOW });
    expect(plan).toMatchObject({
      kind: "stop",
      status: 409,
      body: { code: "already_paid" },
    });
    expect(t.tables.bookings![0]!.coupon_id).toBe(COUPON_A);
  });

  test("a detach the database refuses is `try_again`: the state is unknown, so no payment", async () => {
    const t = setup(
      { ...baseTables(), coupons: [couponA({ active: false })] },
      {
        answer: (table, kind) =>
          table === "bookings" && kind === "update"
            ? { data: null, error: { code: "57014", message: "timeout" } }
            : undefined,
      },
    );
    const plan = await resolveCheckoutCoupon(input(t.db), { now: NOW });
    expect(plan).toMatchObject({ kind: "stop", status: 503 });
    expect(t.tables.bookings![0]!.coupon_id).toBe(COUPON_A);
  });
});

describe("a coupon the online discount beats", () => {
  test("it is taken off and the order goes at the online price the step showed; the use is the route's to free", async () => {
    const t = setup({
      ...baseTables(),
      app_settings: [payments(30)],
      coupon_redemptions: [usage(BOOKING)],
    });
    const plan = await resolveCheckoutCoupon(input(t.db), { now: NOW });
    expect(plan).toEqual({
      kind: "go",
      guard: { kind: "no_coupon" },
      coupon: null,
    });
    expect(t.calls).toEqual([]);
    expect(t.tables.bookings![0]!.coupon_id).toBeNull();
    // Still there: the price has not been rewritten yet.
    expect(t.tables.coupon_redemptions).toEqual([usage(BOOKING)]);
    expect(t.tables.bookings![0]).toMatchObject({
      price_eur: 63,
      stripe_session_id: ORDER,
    });
  });

  test("a tie goes to the online discount too", async () => {
    // 10 % each way.
    const t = setup({ ...baseTables(), app_settings: [payments(10)] });
    const plan = await resolveCheckoutCoupon(input(t.db), { now: NOW });
    expect(plan).toMatchObject({ kind: "go", guard: { kind: "no_coupon" } });
    expect(t.calls).toEqual([]);
  });
});

describe("the function or the numbers cannot be trusted: no payment, nothing else changes", () => {
  const untouched = (t: ReturnType<typeof setup>) => {
    expect(t.tables.bookings![0]).toEqual(booking());
    expect(updatesOf(t.log)).toEqual([]);
  };

  test("a booking the function says is not open: `not_open`", async () => {
    const t = setup(baseTables(), {
      reserve: () => ({
        data: null,
        error: { code: "23514", message: "booking is not open for a coupon" },
      }),
    });
    const plan = await resolveCheckoutCoupon(input(t.db), { now: NOW });
    expect(plan).toEqual({
      kind: "stop",
      status: 409,
      body: { error: "Booking is not waiting for a payment", code: "not_open" },
    });
    untouched(t);
  });

  test("the stand-in itself raises it for a booking that is not pending, or is not payable: `not_open`, unless the booking holds money", async () => {
    for (const [row, code] of [
      [booking({ status: "confirmed" }), "not_open"],
      [booking({ payment_status: null }), "not_open"],
      // Money held says so: the form shows the booking as paid.
      [booking({ payment_status: "paid" }), "already_paid"],
    ] as const) {
      const t = setup({ ...baseTables(), bookings: [row] });
      expect({
        row: row.payment_status,
        answer: await resolveCheckoutCoupon(input(t.db), { now: NOW }),
      }).toMatchObject({ answer: { status: 409, body: { code } } });
    }
  });

  test.each([
    [
      "an error that is not the function's own",
      { code: "PGRST202", message: "no such function" },
    ],
    ["a database failure", { code: "57014", message: "timeout" }],
    ["an error with no code", { message: "fetch failed" }],
  ])("%s is `try_again`", async (_n, error) => {
    const t = setup(baseTables(), {
      reserve: () => ({ data: null, error }),
    });
    const plan = await resolveCheckoutCoupon(input(t.db), { now: NOW });
    expect(plan).toMatchObject({
      kind: "stop",
      status: 503,
      body: { error: TRY_AGAIN, code: TRY_AGAIN },
    });
    untouched(t);
  });

  test("a call that throws is `try_again`", async () => {
    const t = setup(baseTables(), { reserveThrows: true });
    const plan = await resolveCheckoutCoupon(input(t.db), { now: NOW });
    expect(plan).toMatchObject({ kind: "stop", status: 503 });
    untouched(t);
  });

  test.each([
    ["nothing", null],
    ["a list", ["ok"]],
    ["an object", { result: "ok" }],
    ["a number", 1],
    ["nothing at all", undefined],
  ])("an answer that is %s is not a word this code knows", async (_n, data) => {
    const t = setup(baseTables(), { reserve: () => ({ data, error: null }) });
    const plan = await resolveCheckoutCoupon(input(t.db), { now: NOW });
    expect(plan).toMatchObject({ kind: "stop", status: 503 });
    untouched(t);
  });

  const attach = (
    extra: Partial<Extract<CouponDecision, { kind: "attach" }>>,
  ) =>
    ({
      kind: "attach",
      couponId: COUPON_A,
      code: "WELCOME10",
      listCents: 7000,
      discountCents: 700,
      chargeCents: 6300,
      ...extra,
    }) as CouponDecision;

  test.each([
    ["a charge of 0", { chargeCents: 0, discountCents: 7000 }],
    [
      "a charge under what the bank takes",
      { chargeCents: 99, discountCents: 6901 },
    ],
    ["a negative charge", { chargeCents: -100, discountCents: 7100 }],
    ["amounts that do not add up", { chargeCents: 6300, discountCents: 600 }],
    ["a discount of 0", { chargeCents: 7000, discountCents: 0 }],
    ["cents that are not whole", { chargeCents: 6300.5, discountCents: 699.5 }],
    ["a charge that is not a number", { chargeCents: Number.NaN }],
    ["a coupon that is not the booking's", { couponId: COUPON_B }],
  ])("%s is refused before the function is called", async (_n, extra) => {
    const t = setup(baseTables());
    const plan = await resolveCheckoutCoupon(input(t.db), {
      now: NOW,
      decide: async () => attach(extra),
    });
    expect(plan).toMatchObject({
      kind: "stop",
      status: 503,
      body: { code: TRY_AGAIN },
    });
    expect(t.calls).toEqual([]);
    untouched(t);
  });

  test("the booking's coupon read failing after the booking was found: `try_again`", async () => {
    const t = setup(baseTables(), {
      answer: (table) =>
        table === "coupons"
          ? { data: null, error: { code: "57014", message: "timeout" } }
          : undefined,
    });
    const plan = await resolveCheckoutCoupon(input(t.db), { now: NOW });
    expect(plan).toMatchObject({ kind: "stop", status: 503 });
    untouched(t);
  });
});

describe("the booking moved, or was paid, while the use was being reserved", () => {
  test("`reserve_coupon` says `changed` (the booking carries another coupon now): 409 `changed`, NOTHING is detached, the other tab's use is untouched", async () => {
    const t = setup(
      {
        ...baseTables(),
        coupons: [couponA(), couponA({ id: COUPON_B, code: "SPRING5" })],
        coupon_redemptions: [
          usage(BOOKING, { coupon_id: COUPON_B, code: "SPRING5" }),
        ],
      },
      {
        // Another tab swaps to B after the coupon was read and before the
        // function looks.
        answer: (table) => {
          if (
            table === "coupons" &&
            t.tables.bookings![0]!.coupon_id === COUPON_A
          ) {
            t.tables.bookings![0]!.coupon_id = COUPON_B;
          }
          return undefined;
        },
      },
    );
    const plan = await resolveCheckoutCoupon(input(t.db), { now: NOW });
    expect(plan).toEqual({
      kind: "stop",
      status: 409,
      body: { error: "Booking changed", code: CHANGED },
    });
    // The function was asked, said so, and wrote nothing.
    expect(t.calls).toHaveLength(1);
    expect(t.tables.coupon_redemptions).toEqual([
      usage(BOOKING, { coupon_id: COUPON_B, code: "SPRING5" }),
    ]);
    // Nothing was taken off: the booking carries what the other tab chose.
    expect(updatesOf(t.log)).toEqual([]);
    expect(t.tables.bookings![0]!.coupon_id).toBe(COUPON_B);
  });

  test("the same when the other tab took the coupon off: `changed`, nothing detached, no use of ours left behind", async () => {
    const t = setup(baseTables(), {
      answer: (table) => {
        if (table === "coupons") t.tables.bookings![0]!.coupon_id = null;
        return undefined;
      },
    });
    const plan = await resolveCheckoutCoupon(input(t.db), { now: NOW });
    expect(plan).toMatchObject({ status: 409, body: { code: CHANGED } });
    expect(t.tables.coupon_redemptions).toEqual([]);
    expect(updatesOf(t.log)).toEqual([]);
  });

  test("a payment landed before the function looked: the function raises, money is held, and the answer is `already_paid`, not `not_open`", async () => {
    const t = setup(baseTables(), {
      answer: (table) => {
        if (table === "coupons") {
          Object.assign(t.tables.bookings![0]!, {
            payment_status: "paid",
            amount_paid_eur: 63,
          });
        }
        return undefined;
      },
    });
    const plan = await resolveCheckoutCoupon(input(t.db), { now: NOW });
    expect(plan).toEqual({
      kind: "stop",
      status: 409,
      body: { error: "Booking is already paid", code: "already_paid" },
    });
    expect(t.calls).toHaveLength(1);
    expect(t.tables.coupon_redemptions).toEqual([]);
  });

  test("the booking stopped being open with no money held: still `not_open`; and a re-read that fails says the same, the step reloads", async () => {
    const cancelled = setup({
      ...baseTables(),
      bookings: [booking({ status: "cancelled" })],
    });
    expect(
      await resolveCheckoutCoupon(input(cancelled.db), { now: NOW }),
    ).toMatchObject({ status: 409, body: { code: "not_open" } });

    const unreadable = setup(
      { ...baseTables(), bookings: [booking({ status: "cancelled" })] },
      {
        answer: (table, kind, chain) =>
          table === "bookings" &&
          kind === "select" &&
          asked(chain).includes("amount_paid_eur")
            ? { data: null, error: { code: "57014", message: "timeout" } }
            : undefined,
      },
    );
    expect(
      await resolveCheckoutCoupon(input(unreadable.db), { now: NOW }),
    ).toMatchObject({ status: 409, body: { code: "not_open" } });
  });
});

describe("the conditions the route's write carries", () => {
  const builder = () => {
    const seen: unknown[][] = [];
    const q = {
      is(column: string, value: null) {
        seen.push(["is", column, value]);
        return q;
      },
      eq(column: string, value: string) {
        seen.push(["eq", column, value]);
        return q;
      },
    };
    return { q, seen };
  };

  test("none adds nothing, and so names no column; no coupon asks for none; a coupon asks for it", () => {
    const none = builder();
    expect(guardCoupon(none.q, { kind: "none" })).toBe(none.q);
    expect(none.seen).toEqual([]);

    const nobody = builder();
    guardCoupon(nobody.q, { kind: "no_coupon" });
    expect(nobody.seen).toEqual([["is", "coupon_id", null]]);

    const some = builder();
    guardCoupon(some.q, { kind: "coupon", couponId: COUPON_A });
    expect(some.seen).toEqual([["eq", "coupon_id", COUPON_A]]);
  });
});

describe("the write found nothing to change", () => {
  test("money held is `already_paid`; anything else, or a read that cannot say, is `changed`", async () => {
    const paid = setup({
      ...baseTables(),
      bookings: [booking({ payment_status: "paid", amount_paid_eur: 63 })],
    });
    expect(await lostWrite(paid.db, BOOKING)).toMatchObject({
      status: 409,
      body: { code: "already_paid" },
    });

    const open = setup(baseTables());
    expect(await lostWrite(open.db, BOOKING)).toMatchObject({
      status: 409,
      body: { code: CHANGED },
    });

    const gone = setup({ ...baseTables(), bookings: [] });
    expect(await lostWrite(gone.db, BOOKING)).toMatchObject({
      body: { code: CHANGED },
    });

    const broken = setup(baseTables(), {
      answer: () => {
        throw new Error("socket closed");
      },
    });
    expect(await lostWrite(broken.db, BOOKING)).toMatchObject({
      body: { code: CHANGED },
    });
  });
});

describe("a use the booking no longer needs", () => {
  const guards: [string, CouponGuard, boolean][] = [
    ["no coupon", { kind: "no_coupon" }, true],
    ["a coupon", { kind: "coupon", couponId: COUPON_A }, false],
    ["no such column", { kind: "none" }, false],
  ];

  test.each(guards)(
    "%s: the function is asked: %p",
    async (_n, guard, asks) => {
      const t = setup({
        ...baseTables(),
        bookings: [booking({ coupon_id: null })],
        coupon_redemptions: [usage(BOOKING), usage(OTHER_BOOKING)],
      });
      await releaseStaleUse(t.db, BOOKING, guard);
      expect(t.calls).toEqual(
        asks
          ? [{ name: "release_coupon_use", args: { p_booking_id: BOOKING } }]
          : [],
      );
      expect(t.tables.coupon_redemptions).toEqual(
        asks ? [usage(OTHER_BOOKING)] : [usage(BOOKING), usage(OTHER_BOOKING)],
      );
      // Never a query of the table from this code: the database decides and
      // deletes in one transaction.
      expect(t.log).toEqual([]);
    },
  );

  test("a booking that carries a coupon by the time the function looks keeps its LIVE use: another tab applied it and reserved", async () => {
    const t = setup(
      {
        ...baseTables(),
        bookings: [booking({ coupon_id: null })],
        coupon_redemptions: [usage(BOOKING)],
      },
      {
        // Tab B: applies the coupon and reserves, after tab A's write and
        // before tab A's release lands.
        beforeRelease: () => {
          t.tables.bookings![0]!.coupon_id = COUPON_A;
          Object.assign(t.tables.coupon_redemptions![0]!, {
            discount_cents: 1300,
            final_cents: 11700,
            list_cents: 13000,
          });
        },
      },
    );
    await releaseStaleUse(t.db, BOOKING, { kind: "no_coupon" });
    expect(t.calls).toHaveLength(1);
    expect(t.tables.coupon_redemptions).toEqual([
      usage(BOOKING, {
        discount_cents: 1300,
        final_cents: 11700,
        list_cents: 13000,
      }),
    ]);
  });

  test("a failure of the function, or a call that throws, is logged and never stops the payment", async () => {
    for (const options of [
      {
        release: () => ({
          data: null,
          error: { code: "57014", message: "timeout" },
        }),
      },
      { releaseThrows: true },
    ] as Setup[]) {
      const t = setup(
        {
          ...baseTables(),
          bookings: [booking({ coupon_id: null })],
          coupon_redemptions: [usage(BOOKING)],
        },
        options,
      );
      await expect(
        releaseStaleUse(t.db, BOOKING, { kind: "no_coupon" }),
      ).resolves.toBeUndefined();
      expect(t.tables.coupon_redemptions).toEqual([usage(BOOKING)]);
    }
  });
});

describe("the release is scheduled, not awaited", () => {
  const stale = () => ({
    ...baseTables(),
    bookings: [booking({ coupon_id: null })],
    coupon_redemptions: [usage(BOOKING), usage(OTHER_BOOKING)],
  });
  const sleep = (ms: number) =>
    new Promise((resolve) => setTimeout(resolve, ms));

  test("it only asks for a booking that carries no coupon at the route's write: any other guard schedules nothing", () => {
    for (const guard of [
      { kind: "coupon", couponId: COUPON_A },
      { kind: "none" },
    ] as CouponGuard[]) {
      const t = setup(stale());
      const kept: Promise<unknown>[] = [];
      scheduleStaleUseRelease(t.db, BOOKING, guard, {
        keepAlive: (work) => void kept.push(work),
      });
      expect({ guard, kept: kept.length, calls: t.calls }).toEqual({
        guard,
        kept: 0,
        calls: [],
      });
    }
  });

  test("it returns at once with the release started, and hands the platform the work to keep alive", async () => {
    const t = setup(stale());
    const kept: Promise<unknown>[] = [];
    const returned = scheduleStaleUseRelease(
      t.db,
      BOOKING,
      { kind: "no_coupon" },
      { keepAlive: (work) => void kept.push(work) },
    );
    // Nothing to wait for: it is not a promise.
    expect(returned).toBeUndefined();
    // The call was begun before it returned, and it is the function.
    expect(t.calls).toEqual([
      { name: "release_coupon_use", args: { p_booking_id: BOOKING } },
    ]);
    expect(kept).toHaveLength(1);
    await kept[0];
    expect(t.tables.coupon_redemptions).toEqual([usage(OTHER_BOOKING)]);
  });

  test("a release that never comes back does not hold anybody: the caller got control back, and what is kept alive lets go at the grace", async () => {
    const t = setup(stale(), { release: () => new Promise(() => {}) as never });
    const kept: Promise<unknown>[] = [];
    const started = Date.now();
    scheduleStaleUseRelease(
      t.db,
      BOOKING,
      { kind: "no_coupon" },
      { keepAlive: (work) => void kept.push(work), graceMs: 30 },
    );
    expect(Date.now() - started).toBeLessThan(25);
    expect(kept).toHaveLength(1);
    // The platform's hold ends at the grace, hung call or not.
    await kept[0];
    expect(Date.now() - started).toBeGreaterThanOrEqual(25);
    expect(t.tables.coupon_redemptions).toEqual([
      usage(BOOKING),
      usage(OTHER_BOOKING),
    ]);
  });

  test("a quick release lets go at once, not at the grace", async () => {
    const t = setup(stale());
    const kept: Promise<unknown>[] = [];
    const started = Date.now();
    scheduleStaleUseRelease(
      t.db,
      BOOKING,
      { kind: "no_coupon" },
      { keepAlive: (work) => void kept.push(work), graceMs: 5_000 },
    );
    await kept[0];
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  test("a failure, a throw, or a keeper that throws is logged and never reaches the caller", async () => {
    for (const options of [
      { release: () => ({ data: null, error: { message: "boom" } }) },
      { releaseThrows: true },
    ] as Setup[]) {
      const t = setup(stale(), options);
      const kept: Promise<unknown>[] = [];
      expect(() =>
        scheduleStaleUseRelease(
          t.db,
          BOOKING,
          { kind: "no_coupon" },
          { keepAlive: (work) => void kept.push(work) },
        ),
      ).not.toThrow();
      await kept[0];
    }
    const t = setup(stale());
    expect(() =>
      scheduleStaleUseRelease(
        t.db,
        BOOKING,
        { kind: "no_coupon" },
        {
          keepAlive: () => {
            throw new Error("no request here");
          },
        },
      ),
    ).not.toThrow();
  });

  test("with no platform to hand it to (a script, a test), the release runs anyway, un-deferred", async () => {
    const t = setup(stale());
    scheduleStaleUseRelease(t.db, BOOKING, { kind: "no_coupon" });
    expect(t.calls).toHaveLength(1);
    await sleep(10);
    expect(t.tables.coupon_redemptions).toEqual([usage(OTHER_BOOKING)]);
  });

  test("the grace is ten seconds", () => {
    expect(RELEASE_GRACE_MS).toBe(10_000);
  });
});

describe("the brake: per caller, only where a use is taken", () => {
  const IP = "203.0.113.5";

  test("the limit is thirty uses in ten minutes", () => {
    expect(CHECKOUT_COUPON_LIMIT).toEqual({ max: 30, windowMs: 600_000 });
  });

  test("over the limit nothing is reserved, nothing is changed, and she may try again", async () => {
    const brake = createRateLimiter({ max: 2, windowMs: 60_000 });
    const answers = [];
    const t = setup(baseTables());
    for (let attempt = 0; attempt < 3; attempt++) {
      answers.push(
        await resolveCheckoutCoupon(input(t.db, { ip: IP }), {
          now: NOW,
          brake,
        }),
      );
    }
    expect(answers.map((plan) => plan.kind)).toEqual(["go", "go", "stop"]);
    expect(answers[2]).toEqual({
      kind: "stop",
      status: 503,
      body: { error: TRY_AGAIN, code: TRY_AGAIN },
    });
    // Two uses taken, never a third, and the booking is as it was.
    expect(t.calls).toHaveLength(2);
    expect(t.tables.bookings![0]).toEqual(booking());
    expect(updatesOf(t.log)).toEqual([]);
  });

  test("another caller is not held by it, and no address means nobody to count", async () => {
    const brake = createRateLimiter({ max: 1, windowMs: 60_000 });
    const t = setup(baseTables());
    const run = (ip: string | null) =>
      resolveCheckoutCoupon(input(t.db, { ip }), { now: NOW, brake });
    expect((await run(IP)).kind).toBe("go");
    expect((await run(IP)).kind).toBe("stop");
    expect((await run("203.0.113.6")).kind).toBe("go");
    for (let attempt = 0; attempt < 4; attempt++) {
      expect((await run(null)).kind).toBe("go");
    }
    // An address that is not one counts nobody either.
    expect((await run("not an address")).kind).toBe("go");
  });

  test("an IPv6 address is its /64, as everywhere else: a household is one caller", async () => {
    const brake = createRateLimiter({ max: 1, windowMs: 60_000 });
    const t = setup(baseTables());
    const run = (ip: string) =>
      resolveCheckoutCoupon(input(t.db, { ip }), { now: NOW, brake });
    expect((await run("2001:db8:1:2::1")).kind).toBe("go");
    expect((await run("2001:db8:1:2:ffff::9")).kind).toBe("stop");
    expect((await run("2001:db8:1:3::1")).kind).toBe("go");
  });

  test("it counts only a use about to be taken: an ordinary checkout, a coupon the judge refuses, and one the online discount beats never touch it", async () => {
    const brake = createRateLimiter({ max: 1, windowMs: 60_000 });
    const run = async (tables: Tables) => {
      const t = setup(tables);
      for (let attempt = 0; attempt < 3; attempt++) {
        await resolveCheckoutCoupon(input(t.db, { ip: IP }), {
          now: NOW,
          brake,
        });
      }
    };
    // No coupon.
    await run({ ...baseTables(), bookings: [booking({ coupon_id: null })] });
    // The judge says no (switched off).
    await run({ ...baseTables(), coupons: [couponA({ active: false })] });
    // The online discount beats it.
    await run({ ...baseTables(), app_settings: [payments(30)] });
    // The column is not there.
    const absent = setup(baseTables(), {
      answer: (table, kind, chain) =>
        isCouponRead(table, kind, chain) ? NO_COLUMN : undefined,
    });
    await resolveCheckoutCoupon(input(absent.db, { ip: IP }), {
      now: NOW,
      brake,
    });
    expect(brake.size()).toBe(0);
    // And the first real attempt still has its turn.
    const t = setup(baseTables());
    expect(
      (
        await resolveCheckoutCoupon(input(t.db, { ip: IP }), {
          now: NOW,
          brake,
        })
      ).kind,
    ).toBe("go");
  });

  test("the address is the head of x-forwarded-for, when it is plainly one", () => {
    expect(forwardedIp("203.0.113.5")).toBe("203.0.113.5");
    expect(forwardedIp("203.0.113.5, 10.0.0.1, 10.0.0.2")).toBe("203.0.113.5");
    expect(forwardedIp(" 2001:db8::1 ")).toBe("2001:db8::1");
    for (const nothing of [
      null,
      undefined,
      "",
      "   ",
      ", 10.0.0.1",
      "unknown",
      "203.0.113.5; DROP TABLE",
      "1".repeat(60),
    ]) {
      expect(forwardedIp(nothing)).toBeNull();
    }
  });
});

describe("what the history says of a coupon", () => {
  const coupon: CheckoutCoupon = {
    couponId: COUPON_A,
    code: "WELCOME10",
    listCents: 7000,
    discountCents: 700,
    chargeCents: 6300,
  };

  test("nothing without one", () => {
    expect(couponHistory(null)).toEqual({ summary: "", payload: {} });
  });

  test("a Spanish line with the code and the discount, and four numbers and ids in the payload, never the coupon's name or rules", () => {
    const { summary, payload } = couponHistory(coupon);
    expect(summary.replace(/ /g, " ")).toBe(" · cupón WELCOME10 −7,00 €");
    expect(payload).toEqual({
      couponId: COUPON_A,
      couponCode: "WELCOME10",
      listCents: 7000,
      discountCents: 700,
    });
    const text = JSON.stringify({ summary, payload });
    for (const secret of ["Internal", "eligibility", "max_", "name"]) {
      expect(text).not.toContain(secret);
    }
  });
});

describe("it is the shared judge, and it never prices on its own", () => {
  test("the judge is asked about the booking's own session type, service, price, address and id", async () => {
    const t = setup(baseTables());
    const asks: unknown[] = [];
    await resolveCheckoutCoupon(input(t.db), {
      now: NOW,
      decide: async (asked) => {
        asks.push(asked);
        return { kind: "refused", reason: "invalid" };
      },
    });
    expect(asks).toHaveLength(1);
    expect(asks[0]).toEqual({
      code: "WELCOME10",
      serviceId: SERVICE,
      tierId: TIER,
      priceEur: 70,
      // The address as the row holds it: the judge normalises it itself.
      email: "Ana@X.com",
      bookingId: BOOKING,
      now: NOW,
    });
  });

  test("a stop is never anything but a plan: nothing in this module throws", async () => {
    const t = setup(baseTables());
    const plan = await resolveCheckoutCoupon(input(t.db), {
      now: NOW,
      decide: async () => {
        throw new Error("boom");
      },
    });
    expect(plan.kind).toBe("stop");
    expect(plan).toMatchObject({ status: 503 });
  });
});
