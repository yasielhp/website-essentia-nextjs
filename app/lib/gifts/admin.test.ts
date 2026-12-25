import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";
import { giftsDb, paidGift, type GiftDb, type Row } from "./fake-gifts-db";

/**
 * The real list, redeem and re-send of the dashboard with the database
 * replaced by an in-memory `gift_cards` that RUNS the conditions the code
 * sends, the role check, the booking access, the history and the mailer
 * replaced. What it pins: admin and staff only (a partner is `forbidden`), the
 * list leaves out what is not for the screen (the dedication) and flags what
 * needs a person (a differing amount, a card claimed and never delivered), a
 * redemption is ONE conditional write that also stamps its time, an expired or
 * already redeemed card is refused, a booking is checked before anything is
 * written and its money is never touched, and a re-send has a brake.
 */

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  guard: { ...(await import("@/lib/auth-guard")) },
  access: { ...(await import("@/lib/bookings/booking-access")) },
  record: { ...(await import("@/lib/booking-events/record")) },
  send: { ...(await import("@/emails/send")) },
};
const ENV_KEY = process.env.RESEND_API_KEY;

type Who = { userId: string; role: string } | "stranger" | "partner";

let current: ReturnType<typeof giftsDb>;
let who: Who = { userId: "u-admin", role: "admin" };
let accessAnswer:
  { ok: true; booking: { id: string } } | { ok: false; error: string } = {
  ok: true,
  booking: { id: "b-1" },
};
let accessCalls: unknown[][] = [];
let events: Record<string, unknown>[] = [];
let mailAnswer: "ok" | "refused" = "ok";
let mails: { to: string; blindCopy?: boolean }[] = [];

let list: typeof import("./admin").listGiftCardsCore;
let redeem: typeof import("./admin").redeemGiftCardCore;
let resend: typeof import("./admin").resendGiftCardCore;
let cancel: typeof import("./admin").cancelGiftCardCore;
let restore: typeof import("./admin").restoreGiftCardCore;
let update: typeof import("./admin").updateGiftCardCore;
let one: typeof import("./admin").getGiftCardCore;

const ID = "11111111-1111-4111-8111-111111111111";
const BOOKING = "22222222-2222-4222-8222-222222222222";
const TODAY = new Date("2026-12-07T12:00:00Z");

beforeAll(async () => {
  process.env.RESEND_API_KEY = "re_test";
  mock.module("@/lib/insforge-admin", () => ({
    getAdminClient: () => ({ database: current.db as GiftDb }),
  }));
  mock.module("@/lib/auth-guard", () => ({
    ...real.guard,
    requireRole: async (_token: string | null, roles: string[]) => {
      if (
        who === "stranger" ||
        who === "partner" ||
        !roles.includes(who.role)
      ) {
        throw new real.guard.AuthError("forbidden", 403);
      }
      return who;
    },
  }));
  mock.module("@/lib/bookings/booking-access", () => ({
    ...real.access,
    bookingAccess: async (...args: unknown[]) => {
      accessCalls.push(args);
      return accessAnswer;
    },
  }));
  mock.module("@/lib/booking-events/record", () => ({
    ...real.record,
    recordBookingEvent: async (event: Record<string, unknown>) => {
      events.push(event);
    },
  }));
  mock.module("@/emails/send", () => ({
    ...real.send,
    sendEmailBatch: async ([email]: [{ to: string; blindCopy?: boolean }]) => {
      mails.push({ to: email.to, blindCopy: email.blindCopy });
      return mailAnswer === "ok"
        ? { sent: 1, ids: ["e-1"], error: null, rejected: false }
        : { sent: 0, ids: [null], error: "refused", rejected: true };
    },
  }));
  ({
    listGiftCardsCore: list,
    redeemGiftCardCore: redeem,
    resendGiftCardCore: resend,
    cancelGiftCardCore: cancel,
    restoreGiftCardCore: restore,
    updateGiftCardCore: update,
    getGiftCardCore: one,
  } = await import("./admin"));
});

afterAll(() => {
  setSystemTime();
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/lib/auth-guard", () => real.guard);
  mock.module("@/lib/bookings/booking-access", () => real.access);
  mock.module("@/lib/booking-events/record", () => real.record);
  mock.module("@/emails/send", () => real.send);
  if (ENV_KEY === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = ENV_KEY;
});

beforeEach(() => {
  setSystemTime(TODAY);
  who = { userId: "u-admin", role: "admin" };
  accessAnswer = { ok: true, booking: { id: "b-1" } };
  accessCalls = [];
  events = [];
  mailAnswer = "ok";
  mails = [];
  current = giftsDb([paidGift({ id: ID })]);
});

const card = () => current.rows[0]!;
const gift = (over: Row = {}): Row =>
  paidGift({ receipt_claimed_at: "2026-12-07T09:00:00Z", ...over });

describe("who may ask", () => {
  test("admin and staff may; a partner, a client and a stranger are all `forbidden`", async () => {
    for (const member of [
      { userId: "u-1", role: "admin" },
      { userId: "u-2", role: "staff" },
    ]) {
      who = member;
      expect((await list("token")).ok).toBe(true);
    }
    current = giftsDb([paidGift({ id: ID })]);
    for (const outsider of [
      "stranger",
      "partner",
      { userId: "u-3", role: "client" },
    ] as Who[]) {
      who = outsider;
      expect(await list("token")).toEqual({ ok: false, error: "forbidden" });
      expect(await redeem("token", { id: ID })).toEqual({
        ok: false,
        error: "forbidden",
      });
      expect(await resend("token", { id: ID })).toEqual({
        ok: false,
        error: "forbidden",
      });
    }
    // Nothing was read or written for any of them.
    expect(current.calls).toEqual([]);
    expect(mails).toEqual([]);
  });
});

describe("the list", () => {
  test("newest first, without the dedication, with what needs a person flagged", async () => {
    current = giftsDb([
      gift({ id: "a", created_at: "2026-12-01", code: "ESS-AAAAAAAA" }),
      gift({
        id: "b",
        created_at: "2026-12-05",
        code: "ESS-BBBBBBBB",
        amount_paid_cents: 6500,
        payment_flag: "amount_mismatch",
      }),
      gift({
        id: "c",
        created_at: "2026-12-03",
        code: "ESS-CCCCCCCC",
        delivery_claimed_at: "2026-12-03T10:00:00Z",
      }),
      gift({
        id: "d",
        created_at: "2026-12-02",
        code: "ESS-DDDDDDDD",
        expires_at: "2026-12-06",
      }),
      gift({
        id: "e",
        created_at: "2026-12-04",
        code: "ESS-EEEEEEEE",
        receipt_claimed_at: null,
      }),
    ]);
    const reply = await list("token");
    if (!reply.ok) throw new Error("expected a list");
    expect(reply.cards.map((c) => c.id)).toEqual(["b", "e", "c", "d", "a"]);
    const by = Object.fromEntries(reply.cards.map((c) => [c.id, c]));
    expect(by.b!.paymentFlag).toBe("amount_mismatch");
    expect(by.b!.amountPaidCents).toBe(6500);
    expect(by.c!.stuck).toBe(true);
    expect(by.a!.stuck).toBe(false);
    expect(by.e!.receiptPending).toBe(true);
    expect(by.a!.receiptPending).toBe(false);
    expect(by.d!.expired).toBe(true);
    expect(by.a!.expired).toBe(false);
    // «Reenviar»: a card due now, never one past its day.
    expect(by.a!.resendable).toBe(true);
    expect(by.d!.resendable).toBe(false);
    // The bank's order is, to match a card against the Redsys portal.
    expect(by.a!.redsysOrder).toBe("12345678G001");
    // Paid online unless the desk said how.
    expect(by.a!.paidMethod).toBeNull();
    // The dedication is not for the list.
    expect(JSON.stringify(reply)).not.toContain("cariño");
  });

  test("«Reenviar» is offered for a card sent or due, not for one set for a later day", async () => {
    current = giftsDb([
      gift({ id: "now", deliver_on: null }),
      gift({ id: "today", deliver_on: "2026-12-07" }),
      gift({ id: "later", deliver_on: "2026-12-24" }),
      gift({
        id: "sent",
        status: "delivered",
        deliver_on: "2026-12-01",
        delivered_at: "2026-12-01T08:00:00Z",
      }),
      gift({ id: "used", status: "redeemed" }),
    ]);
    const reply = await list("token");
    if (!reply.ok) throw new Error("expected a list");
    const by = Object.fromEntries(reply.cards.map((c) => [c.id, c]));
    expect(by.now!.resendable).toBe(true);
    expect(by.today!.resendable).toBe(true);
    expect(by.later!.resendable).toBe(false);
    expect(by.sent!.resendable).toBe(true);
    expect(by.used!.resendable).toBe(false);
  });

  test("a redeemed card whose booking was cancelled says so, for «Reponer»; one whose booking stands does not", async () => {
    const B2 = "33333333-3333-4333-8333-333333333333";
    const B3 = "44444444-4444-4444-8444-444444444444";
    current = giftsDb(
      [
        gift({
          id: "cancelled-booking",
          status: "redeemed",
          redeemed_at: "2026-12-05T10:00:00Z",
          redeemed_booking_id: BOOKING,
        }),
        gift({
          id: "standing-booking",
          status: "redeemed",
          redeemed_at: "2026-12-05T10:00:00Z",
          redeemed_booking_id: B2,
        }),
        // Redeemed with no booking named, and a booking that is gone.
        gift({
          id: "no-booking",
          status: "redeemed",
          redeemed_booking_id: null,
        }),
        gift({
          id: "gone-booking",
          status: "redeemed",
          redeemed_booking_id: B3,
        }),
        gift({ id: "paid" }),
      ],
      {},
      {
        bookings: [
          { id: BOOKING, status: "cancelled" },
          { id: B2, status: "confirmed" },
        ],
      },
    );
    const reply = await list("token");
    if (!reply.ok) throw new Error("expected a list");
    const by = Object.fromEntries(reply.cards.map((c) => [c.id, c]));
    expect(by["cancelled-booking"]!.redeemedBooking).toBe("cancelled");
    expect(by["standing-booking"]!.redeemedBooking).toBeNull();
    expect(by["no-booking"]!.redeemedBooking).toBeNull();
    expect(by["gone-booking"]!.redeemedBooking).toBeNull();
    expect(by.paid!.redeemedBooking).toBeNull();
    // Only the redeemed cards' bookings are asked for, by id, id and status.
    const bookingReads = current.calls.filter(
      (c) =>
        c.kind === "select" && c.filters.some((f) => f.startsWith("in(id,")),
    );
    expect(bookingReads).toHaveLength(1);
    expect(bookingReads[0]!.filters[0]).toBe(
      `in(id,${JSON.stringify([BOOKING, B2, B3])})`,
    );
    // Nothing is written: the list only tells; the team decides.
    expect(current.calls.filter((c) => c.kind === "update")).toEqual([]);
  });

  test("a booking read that fails is said on the card, never guessed, and the list still shows", async () => {
    current = giftsDb(
      [
        gift({
          id: "r",
          status: "redeemed",
          redeemed_booking_id: BOOKING,
        }),
        gift({ id: "p" }),
      ],
      { failReadOf: { table: "bookings", error: { code: "XX000" } } },
      { bookings: [{ id: BOOKING, status: "cancelled" }] },
    );
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const reply = await list("token");
    quiet.mockRestore();
    if (!reply.ok) throw new Error("expected a list");
    const by = Object.fromEntries(reply.cards.map((c) => [c.id, c]));
    expect(by.r!.redeemedBooking).toBe("unreadable");
    expect(by.p!.redeemedBooking).toBeNull();
  });

  test("unpaid orders are left out and counted, unless asked for", async () => {
    current = giftsDb([
      gift({ id: "a" }),
      paidGift({ id: "p", status: "pending", code: null }),
      paidGift({ id: "f", status: "failed", code: null }),
      gift({ id: "x", status: "cancelled" }),
    ]);
    const hidden = await list("token");
    if (!hidden.ok) throw new Error("expected a list");
    expect(hidden.cards.map((c) => c.id).sort()).toEqual(["a", "x"]);
    expect(hidden.hiddenUnpaid).toBe(2);
    const all = await list("token", { includeUnpaid: true });
    if (!all.ok) throw new Error("expected a list");
    expect(all.cards).toHaveLength(4);
    expect(all.hiddenUnpaid).toBe(0);
  });

  test("a list past its cap says so", async () => {
    current = giftsDb(
      Array.from({ length: 501 }, (_, i) =>
        gift({
          id: `g-${i}`,
          created_at: `2026-01-${String((i % 28) + 1).padStart(2, "0")}`,
        }),
      ),
    );
    const reply = await list("token");
    if (!reply.ok) throw new Error("expected a list");
    expect(reply.cards).toHaveLength(500);
    expect(reply.truncated).toBe(true);
  });

  test("a database that fails is `failed`, never an empty list", async () => {
    current = giftsDb([gift()], { failAll: { code: "42P01", message: "Ana" } });
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const reply = await list("token");
    const logged = JSON.stringify(quiet.mock.calls);
    quiet.mockRestore();
    expect(reply).toEqual({ ok: false, error: "failed" });
    expect(logged).not.toContain("Ana");
  });
});

describe("redeeming", () => {
  test("one conditional write that also stamps its time", async () => {
    expect(await redeem("token", { id: ID })).toEqual({ ok: true });
    const writes = current.calls.filter((c) => c.kind === "update");
    expect(writes).toHaveLength(1);
    expect(writes[0]!.patch).toMatchObject({
      status: "redeemed",
      redeemed_booking_id: null,
    });
    expect(writes[0]!.patch!.redeemed_at).toBeTruthy();
    expect(writes[0]!.filters).toContain('in(status,["paid","delivered"])');
    expect(card().status).toBe("redeemed");
  });

  test("a delivered card can be redeemed too", async () => {
    card().status = "delivered";
    expect(await redeem("token", { id: ID })).toEqual({ ok: true });
  });

  test("twice is `already_redeemed`, and two at once redeem it once", async () => {
    const both = await Promise.all([
      redeem("token", { id: ID }),
      redeem("token", { id: ID }),
    ]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(both.filter((r) => !r.ok)).toEqual([
      { ok: false, error: "already_redeemed" },
    ]);
    expect(await redeem("token", { id: ID })).toEqual({
      ok: false,
      error: "already_redeemed",
    });
  });

  test("a card that is not paid, or is gone, is refused and nothing is written", async () => {
    for (const status of ["pending", "failed", "cancelled"]) {
      current = giftsDb([paidGift({ id: ID, status, code: null })]);
      expect(await redeem("token", { id: ID })).toEqual({
        ok: false,
        error: "not_redeemable",
      });
      expect(current.calls.filter((c) => c.kind === "update")).toEqual([]);
    }
    current = giftsDb([]);
    expect(await redeem("token", { id: ID })).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  test("an expired card is refused on the Canary calendar: its last day still works", async () => {
    card().expires_at = "2026-12-06";
    expect(await redeem("token", { id: ID })).toEqual({
      ok: false,
      error: "expired",
    });
    card().expires_at = "2026-12-07";
    expect(await redeem("token", { id: ID })).toEqual({ ok: true });
  });

  test("the input is strict: another key, a bad id, a bad booking id", async () => {
    for (const input of [
      {},
      { id: "nope" },
      { id: ID, status: "paid" },
      { id: ID, bookingId: "nope" },
      { id: ID, code: "ESS-AAAAAAAA" },
      null,
      "x",
    ]) {
      expect(await redeem("token", input)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(current.calls).toEqual([]);
  });

  test("with a booking: access is checked BEFORE the card is written, and the history gets one line", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const reply = await redeem("token", { id: ID, bookingId: BOOKING });
    quiet.mockRestore();
    expect(reply).toEqual({ ok: true });
    expect(accessCalls).toHaveLength(1);
    expect(accessCalls[0]![1]).toBe(BOOKING);
    expect(card().redeemed_booking_id).toBe(BOOKING);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      bookingId: BOOKING,
      channel: "system",
      actorId: "u-admin",
      actorRole: "admin",
    });
    // Never the live code: the history is read by whoever may see the
    // booking. The card is named by the bank's order; its id is the payload.
    expect(JSON.stringify(events[0])).not.toContain("ESS-ABCDEFGH");
    expect(String(events[0]!.summary)).toContain("(pedido 12345678G001)");
    expect(events[0]!.payload).toEqual({ giftCardId: ID });
    // The booking is marked as paid with the card apart (`payBookingWithCard`,
    // in settle.test.ts; this fake database refuses any other table, so here
    // it only logs). The history line carries no money.
    expect(JSON.stringify(events[0])).not.toMatch(/price|paid_eur|payment/i);
  });

  test("a booking that is not found, or not this person's, writes nothing and says so", async () => {
    accessAnswer = { ok: false, error: "not_found" };
    expect(await redeem("token", { id: ID, bookingId: BOOKING })).toEqual({
      ok: false,
      error: "booking_not_found",
    });
    accessAnswer = { ok: false, error: "forbidden" };
    expect(await redeem("token", { id: ID, bookingId: BOOKING })).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(current.calls.filter((c) => c.kind === "update")).toEqual([]);
    expect(card().status).toBe("paid");
    expect(events).toEqual([]);
  });

  test("a failed write is `failed`, not a redemption", async () => {
    current = giftsDb([paidGift({ id: ID })], {
      updateError: () => ({ code: "42501", message: "Ana" }),
    });
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    expect(await redeem("token", { id: ID })).toEqual({
      ok: false,
      error: "failed",
    });
    quiet.mockRestore();
    expect(card().status).toBe("paid");
  });
});

describe("cancelling a card (the withdrawal)", () => {
  test("one conditional write that only turns the status: no money, no mail, no history", async () => {
    expect(await cancel("token", { id: ID })).toEqual({ ok: true });
    const writes = current.calls.filter((c) => c.kind === "update");
    expect(writes).toHaveLength(1);
    expect(Object.keys(writes[0]!.patch!).sort()).toEqual([
      "status",
      "updated_at",
    ]);
    expect(writes[0]!.patch).toMatchObject({ status: "cancelled" });
    expect(writes[0]!.filters).toContain('in(status,["paid","delivered"])');
    expect(card().status).toBe("cancelled");
    // The code and the payment stay on the card: it is history, not deleted.
    expect(card().code).toBe("ESS-ABCDEFGH");
    expect(card().paid_at).toBeTruthy();
    expect(mails).toEqual([]);
    expect(events).toEqual([]);
  });

  test("a delivered card can be cancelled too", async () => {
    card().status = "delivered";
    card().delivered_at = "2026-12-07T10:30:00Z";
    expect(await cancel("token", { id: ID })).toEqual({ ok: true });
    expect(card().status).toBe("cancelled");
  });

  test("a card that cannot be cancelled says why and nothing is written", async () => {
    const cases = [
      ["redeemed", "already_redeemed"],
      ["cancelled", "already_cancelled"],
      ["pending", "not_cancellable"],
      ["failed", "not_cancellable"],
    ] as const;
    for (const [status, error] of cases) {
      current = giftsDb([
        paidGift({
          id: ID,
          status,
          redeemed_at: status === "redeemed" ? "2026-12-07T10:00:00Z" : null,
        }),
      ]);
      expect(await cancel("token", { id: ID })).toEqual({ ok: false, error });
      expect(current.calls.filter((c) => c.kind === "update")).toEqual([]);
    }
    current = giftsDb([]);
    expect(await cancel("token", { id: ID })).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  test("twice is `already_cancelled`, and two at once cancel it once", async () => {
    const both = await Promise.all([
      cancel("token", { id: ID }),
      cancel("token", { id: ID }),
    ]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(both.filter((r) => !r.ok)).toEqual([
      { ok: false, error: "already_cancelled" },
    ]);
  });

  test("cancelling and redeeming at the same moment: exactly one of them takes the card", async () => {
    const [a, b] = await Promise.all([
      redeem("token", { id: ID }),
      cancel("token", { id: ID }),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    if (a.ok) {
      expect(card().status).toBe("redeemed");
      expect(b).toEqual({ ok: false, error: "already_redeemed" });
    } else {
      expect(card().status).toBe("cancelled");
    }
  });

  test("a cancelled card is no longer redeemable or sendable, and nothing leaves", async () => {
    expect(await cancel("token", { id: ID })).toEqual({ ok: true });
    expect(await redeem("token", { id: ID })).toEqual({
      ok: false,
      error: "not_redeemable",
    });
    expect(await resend("token", { id: ID })).toEqual({
      ok: false,
      error: "not_sendable",
    });
    expect(mails).toEqual([]);
    expect(card().status).toBe("cancelled");
  });

  test("it is for admin and staff; the input is strict", async () => {
    for (const other of ["partner", "stranger"] as const) {
      who = other;
      expect(await cancel("token", { id: ID })).toEqual({
        ok: false,
        error: "forbidden",
      });
    }
    who = { userId: "u-staff", role: "staff" };
    for (const input of [
      {},
      { id: "nope" },
      { id: ID, status: "paid" },
      null,
    ]) {
      expect(await cancel("token", input)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(card().status).toBe("paid");
    expect(await cancel("token", { id: ID })).toEqual({ ok: true });
  });

  test("a failed write is `failed`, not a cancellation", async () => {
    current = giftsDb([paidGift({ id: ID })], {
      updateError: () => ({ code: "42501", message: "Ana" }),
    });
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    expect(await cancel("token", { id: ID })).toEqual({
      ok: false,
      error: "failed",
    });
    quiet.mockRestore();
    expect(card().status).toBe("paid");
  });
});

describe("putting a redeemed card back", () => {
  const redeemed = (over: Row = {}) =>
    paidGift({
      id: ID,
      status: "redeemed",
      redeemed_at: "2026-12-07T11:00:00Z",
      redeemed_booking_id: null,
      ...over,
    });

  test("one conditional write: back to `paid`, the redemption cleared", async () => {
    current = giftsDb([redeemed()]);
    expect(await restore("token", { id: ID })).toEqual({ ok: true });
    const writes = current.calls.filter((c) => c.kind === "update");
    expect(writes).toHaveLength(1);
    expect(writes[0]!.patch).toMatchObject({
      status: "paid",
      redeemed_at: null,
      redeemed_booking_id: null,
    });
    expect(writes[0]!.filters).toContain('eq(status,"redeemed")');
    expect(card().status).toBe("paid");
    expect(card().redeemed_at).toBeNull();
    expect(events).toEqual([]);
  });

  test("a card that had been sent goes back to `delivered`", async () => {
    current = giftsDb([redeemed({ delivered_at: "2026-12-07T10:30:00Z" })]);
    expect(await restore("token", { id: ID })).toEqual({ ok: true });
    expect(card().status).toBe("delivered");
  });

  test("it can be redeemed again after, and only once more", async () => {
    current = giftsDb([paidGift({ id: ID })]);
    expect(await redeem("token", { id: ID })).toEqual({ ok: true });
    expect(await restore("token", { id: ID })).toEqual({ ok: true });
    expect(await redeem("token", { id: ID })).toEqual({ ok: true });
    expect(await redeem("token", { id: ID })).toEqual({
      ok: false,
      error: "already_redeemed",
    });
  });

  test("a card that is not redeemed is refused and nothing is written", async () => {
    for (const status of ["paid", "delivered", "cancelled", "pending"]) {
      current = giftsDb([paidGift({ id: ID, status })]);
      expect(await restore("token", { id: ID })).toEqual({
        ok: false,
        error: "not_redeemed",
      });
      expect(current.calls.filter((c) => c.kind === "update")).toEqual([]);
    }
    current = giftsDb([]);
    expect(await restore("token", { id: ID })).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  test("two at once put it back once", async () => {
    current = giftsDb([redeemed()]);
    const both = await Promise.all([
      restore("token", { id: ID }),
      restore("token", { id: ID }),
    ]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(both.filter((r) => !r.ok)).toEqual([
      { ok: false, error: "not_redeemed" },
    ]);
  });

  test("an expired card is not put back, on the Canary calendar: its last day still works", async () => {
    current = giftsDb([redeemed({ expires_at: "2026-12-06" })]);
    expect(await restore("token", { id: ID })).toEqual({
      ok: false,
      error: "expired",
    });
    expect(card().status).toBe("redeemed");
    card().expires_at = "2026-12-07";
    expect(await restore("token", { id: ID })).toEqual({ ok: true });
  });

  test("with the booking made for it: refused while that booking stands, allowed once it is cancelled, and the booking's history gets one line", async () => {
    current = giftsDb(
      [redeemed({ redeemed_booking_id: BOOKING })],
      {},
      { bookings: [{ id: BOOKING, status: "confirmed" }] },
    );
    for (const status of ["confirmed", "paid", "pending", "completed"]) {
      current.bookings[0]!.status = status;
      expect(await restore("token", { id: ID })).toEqual({
        ok: false,
        error: "booking_active",
      });
    }
    expect(current.calls.filter((c) => c.kind === "update")).toEqual([]);
    expect(card().status).toBe("redeemed");
    expect(events).toEqual([]);

    current.bookings[0]!.status = "cancelled";
    expect(await restore("token", { id: ID })).toEqual({ ok: true });
    expect(card().status).toBe("paid");
    expect(card().redeemed_booking_id).toBeNull();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      bookingId: BOOKING,
      channel: "system",
      actorId: "u-admin",
      actorRole: "admin",
    });
    // Never the live code: the history is read by whoever may see the
    // booking. The card is named by the bank's order; its id is the payload.
    expect(JSON.stringify(events[0])).not.toContain("ESS-ABCDEFGH");
    expect(String(events[0]!.summary)).toContain("(pedido 12345678G001)");
    expect(events[0]!.payload).toEqual({ giftCardId: ID });
    expect(JSON.stringify(events[0])).not.toMatch(/price|paid_eur|payment/i);
  });

  test("a booking that is gone (its link was cleared with it) is the team's word", async () => {
    current = giftsDb([redeemed({ redeemed_booking_id: BOOKING })]);
    expect(await restore("token", { id: ID })).toEqual({ ok: true });
    expect(card().status).toBe("paid");
  });

  test("a booking that cannot be read is `failed` and nothing is written", async () => {
    current = giftsDb([redeemed({ redeemed_booking_id: BOOKING })], {
      failAll: { code: "XX000", message: "Ana" },
    });
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    expect(await restore("token", { id: ID })).toEqual({
      ok: false,
      error: "failed",
    });
    quiet.mockRestore();
    expect(current.calls.filter((c) => c.kind === "update")).toEqual([]);
  });

  test("it is for admin and staff; the input is strict", async () => {
    current = giftsDb([redeemed()]);
    for (const other of ["partner", "stranger"] as const) {
      who = other;
      expect(await restore("token", { id: ID })).toEqual({
        ok: false,
        error: "forbidden",
      });
    }
    who = { userId: "u-staff", role: "staff" };
    for (const input of [
      {},
      { id: "nope" },
      { id: ID, status: "paid" },
      null,
    ]) {
      expect(await restore("token", input)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(card().status).toBe("redeemed");
    expect(await restore("token", { id: ID })).toEqual({ ok: true });
  });

  test("a failed write is `failed`, not a restoration", async () => {
    current = giftsDb([redeemed()], {
      updateError: () => ({ code: "42501", message: "Ana" }),
    });
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    expect(await restore("token", { id: ID })).toEqual({
      ok: false,
      error: "failed",
    });
    quiet.mockRestore();
    expect(card().status).toBe("redeemed");
  });
});

describe("sending a card again", () => {
  test("to the address on the card, with no copy to the office, and delivered if it was not", async () => {
    expect(await resend("token", { id: ID })).toEqual({ ok: true });
    expect(mails).toEqual([{ to: "lucia@example.test", blindCopy: false }]);
    expect(card().status).toBe("delivered");
  });

  test("a card already delivered is sent again and stays delivered", async () => {
    card().status = "delivered";
    card().delivered_at = "2026-12-05T10:00:00Z";
    expect(await resend("token", { id: ID })).toEqual({ ok: true });
    expect(card().delivered_at).toBe("2026-12-05T10:00:00Z");
  });

  test("an order never paid, or a redeemed card, is not sendable and nothing leaves", async () => {
    for (const status of ["pending", "failed", "cancelled", "redeemed"]) {
      current = giftsDb([
        paidGift({
          id: ID,
          status,
          code:
            status === "pending" || status === "failed" ? null : "ESS-ABCDEFGH",
        }),
      ]);
      expect(await resend("token", { id: ID })).toEqual({
        ok: false,
        error: "not_sendable",
      });
    }
    expect(mails).toEqual([]);
  });

  test("unknown or malformed ids", async () => {
    expect(await resend("token", { id: "nope" })).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(await resend("token", { id: ID, to: "x@y.z" })).toEqual({
      ok: false,
      error: "invalid",
    });
    current = giftsDb([]);
    expect(await resend("token", { id: ID })).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  test("a mailer that refuses is `failed` and the card is not marked", async () => {
    mailAnswer = "refused";
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    expect(await resend("token", { id: ID })).toEqual({
      ok: false,
      error: "failed",
    });
    quiet.mockRestore();
    expect(card().status).toBe("paid");
  });

  test("ten in ten minutes for a member of the team, then `rate_limited`; another member is not held", async () => {
    // Twelve cards: one card pressed twice in a row is a send on its way
    // (`in_progress`), not what this test is about.
    const ids = Array.from(
      { length: 12 },
      (_, i) =>
        `11111111-1111-4111-8111-1111111111${String(i).padStart(2, "0")}`,
    );
    current = giftsDb(ids.map((id) => paidGift({ id })));
    who = { userId: "u-brake", role: "staff" };
    for (let i = 0; i < 10; i++) {
      expect((await resend("token", { id: ids[i] })).ok).toBe(true);
    }
    expect(await resend("token", { id: ids[10] })).toEqual({
      ok: false,
      error: "rate_limited",
    });
    expect(mails).toHaveLength(10);
    who = { userId: "u-other", role: "admin" };
    expect((await resend("token", { id: ids[10] })).ok).toBe(true);
  });

  test("a card set for a later day is not sent early: `scheduled`, and nothing is written", async () => {
    // A member of her own: the brake is per member and kept in memory.
    who = { userId: "u-scheduled", role: "staff" };
    card().deliver_on = "2026-12-24";
    expect(await resend("token", { id: ID })).toEqual({
      ok: false,
      error: "scheduled",
    });
    expect(mails).toEqual([]);
    expect(current.calls.filter((c) => c.kind === "update")).toEqual([]);
    // Its day has come: now it goes.
    card().deliver_on = "2026-12-07";
    expect(await resend("token", { id: ID })).toEqual({ ok: true });
  });

  test("a card past its last day is not sent: `expired`", async () => {
    who = { userId: "u-expired", role: "staff" };
    card().expires_at = "2026-12-06";
    expect(await resend("token", { id: ID })).toEqual({
      ok: false,
      error: "expired",
    });
    expect(mails).toEqual([]);
  });

  test("a press while the cron is sending the card sends nothing: `in_progress`", async () => {
    who = { userId: "u-in-progress", role: "staff" };
    card().delivery_claimed_at = "2026-12-07T11:59:30.000Z";
    expect(await resend("token", { id: ID })).toEqual({
      ok: false,
      error: "in_progress",
    });
    expect(mails).toEqual([]);
  });

  test("with no mail key nothing is sent and it says `failed`", async () => {
    delete process.env.RESEND_API_KEY;
    try {
      expect(await resend("token", { id: ID })).toEqual({
        ok: false,
        error: "failed",
      });
    } finally {
      process.env.RESEND_API_KEY = "re_test";
    }
  });
});

describe("finding a card by its code or its order (past the list's cap)", () => {
  /** 501 newer cards and one old one: the old one is past the cap. */
  const crowded = () =>
    giftsDb([
      ...Array.from({ length: 501 }, (_, i) =>
        gift({
          id: `new-${i}`,
          created_at: `2026-11-${String((i % 28) + 1).padStart(2, "0")}`,
          code: `ESS-NEW${String(i).padStart(5, "0")}`,
          redsys_order: `${String(10000000 + i)}G001`,
        }),
      ),
      gift({
        id: "old",
        created_at: "2025-01-01",
        code: "ESS-QRSTUVWX",
        redsys_order: "87654321G009",
        status: "delivered",
      }),
    ]);

  test("the list stops at its cap, and the old card is not on it", async () => {
    current = crowded();
    const reply = await list("token");
    if (!reply.ok) throw new Error("expected a list");
    expect(reply.truncated).toBe(true);
    expect(reply.cards.some((c) => c.id === "old")).toBe(false);
  });

  test("its code, typed as the team types it (spaces, lower case), finds it, and only it", async () => {
    current = crowded();
    const reply = await list("token", { query: "  ess-qrstuvwx " });
    if (!reply.ok) throw new Error("expected a list");
    expect(reply.cards.map((c) => c.id)).toEqual(["old"]);
    expect(reply.truncated).toBe(false);
    expect(reply.hiddenUnpaid).toBe(0);
    // Exact, on the server: one read by the code, no status filter.
    const read = current.calls.find(
      (c) =>
        c.kind === "select" && c.filters.includes('eq(code,"ESS-QRSTUVWX")'),
    );
    expect(read?.filters.some((f) => f.startsWith("in(status"))).toBe(false);
  });

  test("its bank order finds it too (the number a booking's history names)", async () => {
    current = crowded();
    const reply = await list("token", { query: "87654321g009" });
    if (!reply.ok) throw new Error("expected a list");
    expect(reply.cards.map((c) => c.id)).toEqual(["old"]);
  });

  test("a code nobody has is an empty answer, not an error", async () => {
    current = crowded();
    const reply = await list("token", { query: "ESS-ZZZZZZZZ" });
    expect(reply).toEqual({
      ok: true,
      cards: [],
      truncated: false,
      hiddenUnpaid: 0,
    });
  });

  test("anything that is not a whole code or order is `invalid`, and nothing is read: no partial match", async () => {
    current = crowded();
    for (const query of [
      "ESS-QRST",
      "QRSTUVWX",
      "%",
      "ess-*",
      "",
      "a".repeat(65),
    ]) {
      expect(await list("token", { query })).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(await list("token", { query: "ESS-QRSTUVWX", other: 1 })).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(current.calls).toEqual([]);
  });

  test("an outsider is `forbidden` before the query is even judged", async () => {
    current = crowded();
    who = "partner";
    expect(await list("token", { query: "nonsense" })).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(current.calls).toEqual([]);
  });
});

describe("one card, for its own page", () => {
  test("what the list shows and the dedication, the dates and the booking", async () => {
    current = giftsDb(
      [
        gift({
          id: ID,
          status: "redeemed",
          redeemed_at: "2026-12-07T11:00:00Z",
          redeemed_booking_id: BOOKING,
          created_at: "2026-12-07T09:00:00Z",
        }),
      ],
      {},
      { bookings: [{ id: BOOKING, status: "cancelled" }] },
    );
    const reply = await one("token", { id: ID });
    if (!reply.ok) throw new Error("expected a card");
    expect(reply.card).toMatchObject({
      id: ID,
      message: "Para ti, con cariño",
      createdAt: "2026-12-07T09:00:00Z",
      redeemedBookingId: BOOKING,
      redeemedBooking: "cancelled",
      priceCents: 7000,
      deliverOnEditable: false,
    });
  });

  test("the day may change only on a card nobody has begun to send", async () => {
    const editable = async (over: Row) => {
      current = giftsDb([gift({ id: ID, ...over })]);
      const reply = await one("token", { id: ID });
      return reply.ok && reply.card.deliverOnEditable;
    };
    expect(await editable({})).toBe(true);
    expect(await editable({ delivery_claimed_at: TODAY.toISOString() })).toBe(
      false,
    );
    expect(await editable({ status: "delivered" })).toBe(false);
  });

  test("an unknown id and a text that is none are both `not_found`", async () => {
    for (const input of [{ id: BOOKING }, { id: "nope" }, {}, null]) {
      expect(await one("token", input)).toEqual({
        ok: false,
        error: "not_found",
      });
    }
  });

  test("a partner, a client and a stranger are `forbidden` and nothing is read", async () => {
    for (const other of [
      "partner",
      "stranger",
      { userId: "u-3", role: "client" },
    ] as Who[]) {
      who = other;
      expect(await one("token", { id: ID })).toEqual({
        ok: false,
        error: "forbidden",
      });
    }
    expect(current.calls).toEqual([]);
  });
});

describe("editing a card", () => {
  const NEW = "lucia.bien@example.test";
  const edit = (over: Row = {}) => ({
    id: ID,
    recipientName: "Lucía Bien",
    recipientEmail: NEW,
    senderName: "Ana",
    message: "Otra dedicatoria",
    ...over,
  });
  const refused = (error: string) =>
    ({ ok: false, error }) as Awaited<ReturnType<typeof update>>;

  test("one conditional write, no stamp touched, then «Reenviar» sends to the new address", async () => {
    card().status = "delivered";
    card().delivered_at = "2026-12-01T10:00:00Z";
    card().delivery_claimed_at = "2026-12-01T09:59:00Z";
    const logs = spyOn(console, "info").mockImplementation(() => {});
    const reply = await update(
      "token",
      edit({ recipientEmail: ` ${NEW} `, message: "" }),
    );
    const logged = JSON.stringify(logs.mock.calls);
    logs.mockRestore();
    expect(reply).toEqual({ ok: true });
    expect(card()).toMatchObject({
      recipient_name: "Lucía Bien",
      recipient_email: NEW,
      sender_name: "Ana",
      sender_email: "ana@example.test",
      message: null,
      delivered_at: "2026-12-01T10:00:00Z",
      delivery_claimed_at: "2026-12-01T09:59:00Z",
    });
    const writes = current.calls.filter((c) => c.kind === "update");
    expect(writes).toHaveLength(1);
    expect(Object.keys(writes[0]!.patch!).sort()).toEqual([
      "message",
      "recipient_email",
      "recipient_name",
      "sender_name",
      "updated_at",
    ]);
    expect(writes[0]!.filters).toContain('in(status,["paid","delivered"])');
    expect(writes[0]!.filters).toContain('gte(expires_at,"2026-12-07")');
    // The audit line: the card and who did it, nothing written on it.
    expect(logged).toContain(ID);
    expect(logged).toContain("u-admin");
    expect(logged).not.toContain("@");
    expect(logged).not.toContain("Luc");
    expect(mails).toEqual([]);

    who = { userId: "u-after-edit", role: "staff" };
    expect(await resend("token", { id: ID })).toEqual({ ok: true });
    expect(mails).toEqual([{ to: NEW, blindCopy: false }]);
  });

  test("the day of an unsent card changes, or is cleared, in the same conditional write", async () => {
    for (const deliverOn of ["2026-12-20", null]) {
      current = giftsDb([paidGift({ id: ID, deliver_on: "2026-12-10" })]);
      expect(await update("token", edit({ deliverOn }))).toEqual({ ok: true });
      expect(card().deliver_on).toBe(deliverOn);
      const [write] = current.calls.filter((c) => c.kind === "update");
      expect(write!.filters).toContain('eq(status,"paid")');
      expect(write!.filters).toContain("is(delivery_claimed_at,null)");
      expect(write!.filters).toContain("is(delivered_at,null)");
    }
  });

  test("the day is refused once the card is claimed or sent, and the rest still saves", async () => {
    for (const over of [
      { delivery_claimed_at: TODAY.toISOString() },
      { status: "delivered", delivered_at: TODAY.toISOString() },
    ]) {
      current = giftsDb([paidGift({ id: ID, ...over })]);
      expect(await update("token", edit({ deliverOn: "2026-12-20" }))).toEqual(
        refused("day_locked"),
      );
      expect(card().recipient_email).toBe("lucia@example.test");
      expect(await update("token", edit())).toEqual({ ok: true });
      expect(card().deliver_on).toBeNull();
    }
  });

  test("claimed between the read and the write: nothing is written", async () => {
    current = giftsDb([paidGift({ id: ID })], {
      beforeUpdate: (patch, rows) => {
        if ("deliver_on" in patch) {
          rows[0]!.delivery_claimed_at = TODAY.toISOString();
        }
      },
    });
    expect(await update("token", edit({ deliverOn: "2026-12-20" }))).toEqual(
      refused("day_locked"),
    );
    expect(card().deliver_on).toBeNull();
    expect(card().recipient_email).toBe("lucia@example.test");
  });

  test("never on a card redeemed, cancelled or never paid, nor past its last day", async () => {
    for (const status of ["redeemed", "cancelled", "pending", "failed"]) {
      current = giftsDb([paidGift({ id: ID, status })]);
      expect(await update("token", edit())).toEqual(refused("not_editable"));
      expect(card().recipient_email).toBe("lucia@example.test");
    }
    current = giftsDb([paidGift({ id: ID, expires_at: "2026-12-06" })]);
    expect(await update("token", edit())).toEqual(refused("expired"));
    // Its last day still counts, but no delivery after it.
    current = giftsDb([paidGift({ id: ID, expires_at: "2026-12-07" })]);
    expect(await update("token", edit({ deliverOn: "2026-12-08" }))).toEqual(
      refused("invalid"),
    );
    expect(await update("token", edit())).toEqual({ ok: true });
  });

  test("a card cancelled between the read and the write is not touched", async () => {
    current = giftsDb([paidGift({ id: ID })], {
      beforeUpdate: (patch, rows) => {
        if ("recipient_email" in patch) rows[0]!.status = "cancelled";
      },
    });
    expect(await update("token", edit())).toEqual(refused("not_editable"));
    expect(card().recipient_email).toBe("lucia@example.test");
  });

  test("the input is strict, by the purchase's own rules", async () => {
    for (const input of [
      {},
      null,
      edit({ id: "nope" }),
      edit({ recipientEmail: "not an address" }),
      edit({ recipientEmail: `${"a".repeat(250)}@x.es` }),
      edit({ recipientName: " " }),
      edit({ senderName: "<b>" }),
      edit({ message: "two\nlines" }),
      edit({ message: undefined }),
      edit({ deliverOn: "2026-12-06" }),
      edit({ deliverOn: "2027-12-01" }),
      edit({ status: "paid" }),
      edit({ code: "ESS-ZZZZZZZZ" }),
      edit({ priceCents: 1 }),
      edit({ senderEmail: "x@y.es" }),
      edit({ expiresOn: "2030-01-01" }),
      edit({ tierId: BOOKING }),
    ]) {
      expect(await update("token", input)).toEqual(refused("invalid"));
    }
    current = giftsDb([]);
    expect(await update("token", edit())).toEqual(refused("not_found"));
  });

  test("for admin and staff; a partner or a stranger is `forbidden` and nothing is read", async () => {
    for (const other of ["partner", "stranger"] as const) {
      who = other;
      expect(await update("token", edit())).toEqual(refused("forbidden"));
    }
    expect(current.calls).toEqual([]);
    who = { userId: "u-staff", role: "staff" };
    expect(await update("token", edit())).toEqual({ ok: true });
  });

  test("a failed write is `failed`, and the database's text (the row) is never in a log", async () => {
    current = giftsDb([paidGift({ id: ID })], {
      updateError: () => ({ code: "42501", message: "lucia@example.test" }),
    });
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    expect(await update("token", edit())).toEqual(refused("failed"));
    const logged = JSON.stringify(quiet.mock.calls);
    quiet.mockRestore();
    expect(logged).not.toContain("@");
  });
});
