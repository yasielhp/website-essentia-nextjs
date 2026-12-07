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
    // The bank's order is, to match a card against the Redsys portal.
    expect(by.a!.redsysOrder).toBe("12345678G001");
    // The dedication is not for the list.
    expect(JSON.stringify(reply)).not.toContain("cariño");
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
    const reply = await redeem("token", { id: ID, bookingId: BOOKING });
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
    expect(String(events[0]!.summary)).toContain("ESS-ABCDEFGH");
    // The booking's money is not this action's business: nothing but the
    // history line is written for the booking (the fake database refuses any
    // other table).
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
    who = { userId: "u-brake", role: "staff" };
    for (let i = 0; i < 10; i++) {
      expect((await resend("token", { id: ID })).ok).toBe(true);
    }
    expect(await resend("token", { id: ID })).toEqual({
      ok: false,
      error: "rate_limited",
    });
    expect(mails).toHaveLength(10);
    who = { userId: "u-other", role: "admin" };
    expect((await resend("token", { id: ID })).ok).toBe(true);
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
