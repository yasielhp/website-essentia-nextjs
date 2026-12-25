import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import type { Row } from "./fake-gifts-db";

/**
 * The card of a cancelled booking, and of one brought back, with a database in
 * memory that runs the filters and the patches.
 */
const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  record: { ...(await import("@/lib/booking-events/record")) },
};

let tables: Record<string, Row[]>;
let recorded: { summary: string; payload?: Row }[];

function from(table: string) {
  const tests: ((row: Row) => boolean)[] = [];
  let patch: Row | null = null;
  let single = false;
  let order: string | null = null;
  const run = () => {
    const rows = tables[table]!.filter((row) => tests.every((t) => t(row)));
    if (patch) rows.forEach((row) => Object.assign(row, patch));
    if (order)
      rows.sort((a, b) => String(b[order!]).localeCompare(String(a[order!])));
    return { data: single ? (rows[0] ?? null) : rows, error: null };
  };
  const q = {
    select: () => q,
    update: (p: Row) => ((patch = p), q),
    eq: (k: string, v: unknown) => (tests.push((r) => r[k] === v), q),
    in: (k: string, v: unknown[]) => (tests.push((r) => v.includes(r[k])), q),
    gte: (k: string, v: string) => (tests.push((r) => String(r[k]) >= v), q),
    order: (k: string) => ((order = k), q),
    maybeSingle: () => ((single = true), q),
    then: (resolve: (value: unknown) => void) => resolve(run()),
  };
  return q;
}

let settle: typeof import("./settle");
beforeAll(async () => {
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => ({ database: { from } }),
  }));
  mock.module("@/lib/booking-events/record", () => ({
    ...real.record,
    recordBookingEvent: async (e: (typeof recorded)[number]) => {
      recorded.push(e);
    },
  }));
  settle = await import("./settle");
});
afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/lib/booking-events/record", () => real.record);
});

const card = (over: Row = {}): Row => ({
  id: "card-1",
  status: "redeemed",
  redeemed_booking_id: "b-1",
  redeemed_at: "2026-12-26T10:00:00Z",
  delivered_at: "2026-12-25T10:00:00Z",
  expires_at: "2099-12-25",
  redsys_order: "12345678D001",
  ...over,
});

beforeEach(() => {
  recorded = [];
  tables = {
    gift_cards: [card()],
    bookings: [{ id: "b-1", payment_mode: "gift", payment_status: "paid" }],
    booking_events: [
      {
        booking_id: "b-1",
        payload: { giftCardId: "card-1" },
        created_at: "2026-12-26T10:00:00Z",
      },
    ],
  };
});

/** The session is on 10 January 2027 at 10:00, Canary time (UTC in winter). */
const cancel = (now: string) =>
  settle.settleGiftOnCancel({
    bookingId: "b-1",
    actorRole: "client",
    date: "2027-01-10",
    time: "10:00",
    now: Date.parse(now),
  });

describe("cancelled", () => {
  test("24 hours ahead, the card works again as it was", async () => {
    expect(await cancel("2027-01-09T10:00:00Z")).toEqual({
      gift: true,
      returned: true,
    });
    expect(tables.gift_cards[0]).toMatchObject({
      status: "delivered",
      redeemed_booking_id: null,
      redeemed_at: null,
    });
    expect(recorded[0]!.summary).toContain("repuesta");
    expect(recorded[0]!.payload).toEqual({ giftCardId: "card-1" });
  });

  test("a card never emailed goes back to paid, not to delivered", async () => {
    tables.gift_cards = [card({ delivered_at: null })];
    await cancel("2027-01-08T10:00:00Z");
    expect(tables.gift_cards[0]!.status).toBe("paid");
  });

  test("inside the 24 hours, or once expired, it stays spent and the history says why", async () => {
    expect(await cancel("2027-01-09T10:01:00Z")).toEqual({
      gift: true,
      returned: false,
    });
    expect(recorded[0]!.summary).toContain("menos de 24 h");
    tables.gift_cards = [card({ expires_at: "2027-01-01" })];
    expect((await cancel("2027-01-05T10:00:00Z")).returned).toBe(false);
    expect(recorded[1]!.summary).toContain("caducada");
    expect(tables.gift_cards[0]!.status).toBe("redeemed");
  });

  test("a booking with no card writes nothing", async () => {
    tables.gift_cards = [card({ redeemed_booking_id: "b-2" })];
    expect(await cancel("2027-01-05T10:00:00Z")).toEqual({
      gift: false,
      returned: false,
    });
    expect(recorded).toEqual([]);
  });
});

describe("brought back", () => {
  const back = () =>
    settle.retakeGiftOnReactivation({ bookingId: "b-1", actorRole: "admin" });

  test("its card is taken again when it is still free", async () => {
    tables.gift_cards = [
      card({ status: "delivered", redeemed_booking_id: null }),
    ];
    await back();
    expect(tables.gift_cards[0]).toMatchObject({
      status: "redeemed",
      redeemed_booking_id: "b-1",
    });
    expect(tables.bookings[0]!.payment_mode).toBe("gift");
  });

  test("spent on another booking, or cancelled: this one owes its price", async () => {
    for (const over of [
      { redeemed_booking_id: "b-2" },
      { status: "cancelled", redeemed_booking_id: null },
      {
        status: "delivered",
        redeemed_booking_id: null,
        expires_at: "2020-01-01",
      },
    ]) {
      tables.gift_cards = [card(over)];
      tables.bookings = [
        { id: "b-1", payment_mode: "gift", payment_status: "paid" },
      ];
      await back();
      expect(tables.gift_cards[0]).toMatchObject(over);
      expect(tables.bookings[0]).toMatchObject({
        payment_mode: "none",
        payment_status: "pending",
      });
    }
  });

  test("cancelled late it never lost its card, and any other booking is left alone", async () => {
    await back();
    tables.gift_cards = [];
    tables.bookings = [
      { id: "b-1", payment_mode: "full", payment_status: "paid" },
    ];
    await back();
    expect(tables.bookings[0]!.payment_mode).toBe("full");
    expect(recorded).toEqual([]);
  });
});

describe("redeemed by the team for a booking already made", () => {
  const waiting = (over: Row = {}): Row => ({
    id: "b-1",
    status: "pending",
    payment_status: "pending",
    payment_mode: "none",
    amount_paid_eur: 0,
    tier_id: "tier-1",
    ...over,
  });

  test("one that took nothing is paid with the card: 0 € and confirmed", async () => {
    tables.bookings = [waiting()];
    await settle.payBookingWithCard("b-1", "tier-1");
    expect(tables.bookings[0]).toMatchObject({
      status: "confirmed",
      payment_status: "paid",
      payment_mode: "gift",
      amount_paid_eur: 0,
    });
  });

  test.each([
    ["money", { amount_paid_eur: 20 }],
    ["a bonus", { bonus_id: "x" }],
    ["a coupon", { coupon_id: "x" }],
    ["given away", { payment_mode: "free", payment_status: "paid" }],
    ["cancelled", { status: "cancelled" }],
    ["still a draft", { status: "draft" }],
    ["another session", { tier_id: "tier-2" }],
    ["no mode (old, counted at its price)", { payment_mode: null }],
  ])("one with %s is left as it is", async (_what, over) => {
    tables.bookings = [waiting(over)];
    await settle.payBookingWithCard("b-1", "tier-1");
    expect(tables.bookings[0]).toEqual(waiting(over));
  });
});
