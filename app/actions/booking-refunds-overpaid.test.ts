import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { formatPrice } from "@/utils/format";

/**
 * "Marcar como reembolsado" for the EXCESS of an overpayment, run for real
 * with the database, the session check and the history replaced: a booking
 * that stays paid and confirmed returns only what was over the price, never
 * part of the price itself, and is left paid and holding exactly its price.
 */

const O1 = "790098209516";
const BOOKING = "6f1c1f5e-2a4b-4c39-9d1e-3b2f1a0c9e11";

let actor = { userId: "u-1", role: "admin" };
let bookingRow: Record<string, unknown> = {};
let entries: Record<string, unknown>[] = [];
let writes: { patch: unknown; filters: [string, unknown][] }[] = [];
let recorded: Record<string, unknown>[] = [];

function chain(table: string): unknown {
  let patch: unknown = null;
  const filters: [string, unknown][] = [];
  const result = () => {
    if (table === "bookings" && patch !== null) {
      writes.push({ patch, filters });
      return { data: [{ id: "b-1" }], error: null };
    }
    if (table === "bookings") return { data: bookingRow, error: null };
    if (table === "booking_events") return { data: entries, error: null };
    return { data: null, error: null };
  };
  const proxy: unknown = new Proxy(() => {}, {
    get(_t, prop) {
      if (prop === "then") {
        return (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) =>
          Promise.resolve(result()).then(ok, bad);
      }
      if (prop === "update") {
        return (p: unknown) => {
          patch = p;
          return proxy;
        };
      }
      if (prop === "eq") {
        return (col: string, value: unknown) => {
          filters.push([col, value]);
          return proxy;
        };
      }
      return () => proxy;
    },
    apply: () => proxy,
  });
  return proxy;
}

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  guard: { ...(await import("@/lib/auth-guard")) },
  record: { ...(await import("@/lib/booking-events/record")) },
};
let actions: typeof import("./booking-refunds");

beforeAll(async () => {
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => ({ database: { from: (t: string) => chain(t) } }),
  }));
  mock.module("@/lib/auth-guard", () => ({
    ...real.guard,
    requireRole: async (
      _token: string | null,
      allowed: string[] = ["admin", "staff", "partner"],
    ) => {
      if (!allowed.includes(actor.role)) {
        throw new real.guard.AuthError("Insufficient permissions", 403);
      }
      return actor;
    },
  }));
  mock.module("@/lib/booking-events/record", () => ({
    ...real.record,
    recordBookingEvent: async (e: Record<string, unknown>) => {
      recorded.push(e);
    },
  }));
  actions = await import("./booking-refunds");
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/lib/auth-guard", () => real.guard);
  mock.module("@/lib/booking-events/record", () => real.record);
});

const paidEntry = {
  event: "paid",
  actor_role: "system",
  provider_id: O1,
  payload: { amountEur: 70 },
  created_at: "2026-11-28T10:00:00Z",
};
const excessOwed = {
  event: "refund_owed",
  actor_role: "system",
  provider_id: O1,
  payload: {
    amountEur: 7,
    orderId: O1,
    reason: "overpaid",
    paidEur: 70,
    priceEur: 63,
  },
  created_at: "2026-11-28T10:00:01Z",
};

beforeEach(() => {
  actor = { userId: "u-1", role: "admin" };
  // Paid 70 for a booking that now costs 63, and still confirmed.
  bookingRow = {
    id: "b-1",
    status: "confirmed",
    payment_status: "paid",
    payment_mode: "full",
    amount_paid_eur: "70.00",
    price_eur: 63,
    stripe_session_id: O1,
    balance_settled_method: null,
  };
  entries = [paidEntry, excessOwed];
  writes = [];
  recorded = [];
});

const mark = (input: Record<string, unknown>) =>
  actions.markBookingRefunded("token", {
    bookingId: BOOKING,
    amountEur: 7,
    ...input,
  } as Parameters<typeof actions.markBookingRefunded>[1]);

describe("the booking page of a booking that overpaid", () => {
  test("an administrator sees the excess as the refund owed and may mark it", async () => {
    const view = await actions.fetchBookingRefund("token", "b-1");
    expect(view).toMatchObject({
      orderId: O1,
      onlineEur: 70,
      state: { kind: "owed", amountEur: 7, overpaid: true },
      canMark: true,
      markableNowEur: 7,
      refundableEur: 70,
    });
  });

  test("staff see it but may not mark it", async () => {
    actor = { userId: "u-2", role: "staff" };
    expect((await actions.fetchBookingRefund("token", "b-1"))?.canMark).toBe(
      false,
    );
    expect((await mark({})).error).toBe("unauthorized");
  });
});

describe("marking the excess as returned", () => {
  test("lowers the booking to its price and leaves it paid and confirmed", async () => {
    expect(await mark({ note: "devuelto en Redsys" })).toEqual({ error: null });

    expect(writes).toHaveLength(1);
    // Part of it: the amount goes down to the price, nothing else changes
    // (the state stays `paid`, the status `confirmed`).
    expect(writes[0]!.patch).toEqual({ amount_paid_eur: 63 });
    expect(writes[0]!.filters).toContainEqual(["status", "confirmed"]);
    expect(writes[0]!.filters).toContainEqual(["payment_status", "paid"]);
    expect(writes[0]!.filters).toContainEqual(["amount_paid_eur", 70]);

    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      bookingId: BOOKING,
      channel: "payment",
      event: "refunded",
      providerId: O1,
      payload: {
        amountEur: 7,
        orderId: O1,
        whole: false,
        note: "devuelto en Redsys",
        reason: "overpaid",
      },
    });
    expect(recorded[0]!.summary).toContain(
      `Reembolso hecho · ${formatPrice(7, "es")}`,
    );
    expect(recorded[0]!.summary).toContain("lo que sobraba del pago");
  });

  test("staff lowered the amount by hand to 5: marking 5 leaves it paid at 5, never `refunded`", async () => {
    bookingRow = { ...bookingRow, amount_paid_eur: "5.00" };
    // The page still owes what the booking holds, at most.
    expect(await actions.fetchBookingRefund("token", "b-1")).toMatchObject({
      state: { kind: "owed", amountEur: 5, overpaid: true },
      markableNowEur: 5,
    });

    expect(await mark({ amountEur: 5 })).toEqual({ error: null });
    expect(writes).toHaveLength(1);
    // The books are not touched: under the price there is nothing above it
    // to lower, and the booking is not turned into a refund.
    expect(writes[0]!.patch).toEqual({ amount_paid_eur: 5 });
    expect(writes[0]!.patch).not.toHaveProperty("payment_status");
    expect(recorded[0]).toMatchObject({
      event: "refunded",
      payload: { amountEur: 5, whole: false, reason: "overpaid" },
    });
  });

  test("staff already fixed the amount to the price: marking 7 never takes it below 63, and still settles the refund", async () => {
    bookingRow = { ...bookingRow, amount_paid_eur: "63.00" };
    expect(await mark({ amountEur: 7 })).toEqual({ error: null });
    expect(writes[0]!.patch).toEqual({ amount_paid_eur: 63 });
    expect(writes[0]!.patch).not.toHaveProperty("payment_status");
    // The return is on record, so the pending refund is settled.
    expect(recorded[0]).toMatchObject({
      event: "refunded",
      payload: { amountEur: 7, orderId: O1, reason: "overpaid" },
    });
    entries = [
      paidEntry,
      excessOwed,
      { ...recorded[0], provider_id: O1, created_at: "2026-11-28T11:00:00Z" },
    ];
    expect(await actions.fetchBookingRefund("token", "b-1")).toMatchObject({
      state: { kind: "refunded", amountEur: 7 },
      canMark: false,
    });
  });

  test("staff took it to 65: only the 2 still above the price comes off, the 7 is settled", async () => {
    bookingRow = { ...bookingRow, amount_paid_eur: "65.00" };
    expect(await mark({ amountEur: 7 })).toEqual({ error: null });
    expect(writes[0]!.patch).toEqual({ amount_paid_eur: 63 });
  });

  test("an excess entry with no price of its own is measured against the booking's price", async () => {
    entries = [
      paidEntry,
      {
        ...excessOwed,
        payload: { amountEur: 7, orderId: O1, reason: "overpaid" },
      },
    ];
    expect(await mark({ amountEur: 7 })).toEqual({ error: null });
    expect(writes[0]!.patch).toEqual({ amount_paid_eur: 63 });
  });

  test("never more than the excess: not part of the price, not the whole payment", async () => {
    expect((await mark({ amountEur: 7.01 })).error).toBe("exceeds");
    expect((await mark({ amountEur: 8 })).error).toBe("exceeds");
    expect((await mark({ amountEur: 70 })).error).toBe("exceeds");
    expect(writes).toEqual([]);
    expect(recorded).toEqual([]);
  });

  test("a part of it leaves the rest owed, and the booking still paid", async () => {
    expect(await mark({ amountEur: 3 })).toEqual({ error: null });
    expect(writes[0]!.patch).toEqual({ amount_paid_eur: 67 });

    // The page as it reads afterwards.
    bookingRow = { ...bookingRow, amount_paid_eur: "67.00" };
    entries = [
      paidEntry,
      excessOwed,
      {
        ...recorded[0],
        event: "refunded",
        provider_id: O1,
        created_at: "2026-11-28T11:00:00Z",
      },
    ];
    const view = await actions.fetchBookingRefund("token", "b-1");
    expect(view).toMatchObject({
      state: { kind: "owed", amountEur: 4, overpaid: true },
      markableNowEur: 4,
    });
  });

  test("once it is returned, nothing more can be marked on a live booking", async () => {
    entries = [
      paidEntry,
      excessOwed,
      {
        event: "refunded",
        actor_role: "admin",
        provider_id: O1,
        payload: { amountEur: 7, orderId: O1, reason: "overpaid" },
        created_at: "2026-11-28T11:00:00Z",
      },
    ];
    bookingRow = { ...bookingRow, amount_paid_eur: "63.00" };

    expect((await mark({ amountEur: 1 })).error).toBe("not_cancelled");
    const view = await actions.fetchBookingRefund("token", "b-1");
    expect(view).toMatchObject({
      state: { kind: "refunded", amountEur: 7 },
      canMark: false,
      markableNowEur: 0,
    });
    expect(writes).toEqual([]);
  });

  test("two administrators marking the same 7 at once, on an amount already at the price: the books never read more than the debt", async () => {
    // Staff had already set the amount to the price, so each conditional
    // UPDATE writes the same value and BOTH match: nothing makes one lose.
    bookingRow = { ...bookingRow, amount_paid_eur: "63.00" };
    const [a, b] = await Promise.all([mark({}), mark({})]);
    expect([a, b]).toEqual([{ error: null }, { error: null }]);
    expect(recorded.filter((e) => e.event === "refunded")).toHaveLength(2);

    // The history as it now reads.
    entries = [
      paidEntry,
      excessOwed,
      ...recorded.map((e, i) => ({
        event: e.event,
        actor_role: "admin",
        provider_id: e.providerId,
        payload: e.payload,
        created_at: `2026-11-28T11:00:0${i}Z`,
      })),
    ];
    const view = await actions.fetchBookingRefund("token", "b-1");
    // Returned once (7), not twice (14), and nothing more is owed.
    expect(view).toMatchObject({
      state: { kind: "refunded", amountEur: 7 },
      canMark: false,
      markableNowEur: 0,
      // So a later cancellation returns what is really held, 63, not 56.
      refundableEur: 63,
    });
    expect((await mark({ amountEur: 1 })).error).toBe("not_cancelled");
  });

  test("a live booking with no excess still cannot be marked: it was never cancelled", async () => {
    entries = [paidEntry];
    expect((await mark({ amountEur: 7 })).error).toBe("not_cancelled");
    expect(writes).toEqual([]);
  });

  test("a cancelled booking that waived the refund may still return it all, as always", async () => {
    bookingRow = { ...bookingRow, status: "cancelled" };
    entries = [
      paidEntry,
      excessOwed,
      {
        event: "refund_waived",
        actor_role: "admin",
        provider_id: O1,
        payload: { amountEur: 70, reason: "late" },
        created_at: "2026-11-28T11:00:00Z",
      },
    ];
    // The page still says the excess is owed.
    expect(await actions.fetchBookingRefund("token", "b-1")).toMatchObject({
      state: { kind: "owed", amountEur: 7, overpaid: true },
      markableNowEur: 70,
    });
    // Returning the whole payment is the ordinary return, not the excess.
    expect(await mark({ amountEur: 70 })).toEqual({ error: null });
    expect(writes[0]!.patch).toMatchObject({ payment_status: "refunded" });
    expect(recorded[0]!.payload).not.toHaveProperty("reason");
  });
});
