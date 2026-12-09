import { describe, expect, test } from "bun:test";
import {
  PAY_LINK_CHECKOUT_GRACE_MS,
  PAY_LINK_TTL_MS,
  checkoutChargeOf,
  payLinkDeadline,
  payLinkExpiry,
  payLinkProblem,
  type PayLinkRow,
} from "./payment-link";

const NOW = new Date("2026-12-09T12:00:00Z");
const HOUR = 3_600_000;
const row = (over: Partial<PayLinkRow> = {}): PayLinkRow => ({
  status: "pending",
  payment_status: "pending",
  amount_paid_eur: 0,
  created_by_role: "staff",
  location: "centro",
  tier_id: "t-1",
  date: "2026-12-12",
  time: "10:00",
  ...over,
});

describe("which bookings may be given a link", () => {
  test("a pending, unpaid desk booking at the centre, in the future", () => {
    expect(payLinkProblem(row(), NOW)).toBeNull();
    for (const role of ["admin", "staff", "partner"]) {
      expect(payLinkProblem(row({ created_by_role: role }), NOW)).toBeNull();
    }
    expect(payLinkProblem(row({ payment_status: "failed" }), NOW)).toBeNull();
  });

  test("not one that is confirmed, cancelled or a draft", () => {
    for (const status of ["confirmed", "paid", "cancelled", "draft", null]) {
      expect(payLinkProblem(row({ status }), NOW)).toBe("not_open");
    }
  });

  test("not one that holds money, however it got there", () => {
    for (const over of [
      { payment_status: "paid" },
      { payment_status: "deposit_paid" },
      { payment_status: "refunded" },
      { amount_paid_eur: 30 },
      { amount_paid_eur: "30.00" },
    ]) {
      expect(payLinkProblem(row(over), NOW)).toBe("already_paid");
    }
  });

  test("not one the web form made, nor one with no creator", () => {
    for (const role of ["client", "anonymous", "system", null]) {
      expect(payLinkProblem(row({ created_by_role: role }), NOW)).toBe(
        "not_desk",
      );
    }
  });

  test("only the centre: another place prices differently", () => {
    for (const location of ["habitacion", "domicilio", null]) {
      expect(payLinkProblem(row({ location }), NOW)).toBe("not_centre");
    }
  });

  test("it needs a session type to price, and an hour still to come", () => {
    expect(payLinkProblem(row({ tier_id: null }), NOW)).toBe("no_tier");
    expect(payLinkProblem(row({ date: null }), NOW)).toBe("past");
    expect(
      payLinkProblem(row({ date: "2026-12-09", time: "11:59" }), NOW),
    ).toBe("past");
    expect(payLinkProblem(row({ date: "2026-12-01" }), NOW)).toBe("past");
    expect(
      payLinkProblem(row({ date: "2026-12-09", time: "12:01" }), NOW),
    ).toBe(null);
  });

  test("the first problem is the one said", () => {
    expect(
      payLinkProblem(
        row({ status: "cancelled", payment_status: "paid", location: null }),
        NOW,
      ),
    ).toBe("not_open");
  });
});

describe("how long a link works", () => {
  test("24 hours, owner's decision", () => {
    expect(PAY_LINK_TTL_MS).toBe(24 * HOUR);
    const start = new Date(NOW.getTime() + 5 * 24 * HOUR);
    expect(payLinkExpiry(NOW, start)?.getTime()).toBe(
      NOW.getTime() + 24 * HOUR,
    );
  });

  test("never past the start of the session it pays", () => {
    const start = new Date(NOW.getTime() + 3 * HOUR);
    expect(payLinkExpiry(NOW, start)?.getTime()).toBe(start.getTime());
  });

  test("none for a session that has begun", () => {
    expect(payLinkExpiry(NOW, NOW)).toBeNull();
    expect(payLinkExpiry(NOW, new Date(NOW.getTime() - HOUR))).toBeNull();
  });
});

describe("when the hour of a link booking is released", () => {
  const link = (expiresAt: string) => ({
    channel: "payment",
    event: "payment_link",
    created_at: "2026-12-09T09:00:00Z",
    payload: { expiresAt },
  });
  const checkout = (created_at: string) => ({
    channel: "payment",
    event: "checkout",
    created_at,
    payload: null,
  });

  test("a booking with no link has no deadline: the cron leaves it alone", () => {
    expect(payLinkDeadline([])).toBeNull();
    expect(payLinkDeadline([checkout("2026-12-09T10:00:00Z")])).toBeNull();
    expect(
      payLinkDeadline([
        {
          channel: "email",
          event: "payment_link",
          created_at: null,
          payload: { expiresAt: "2026-12-10T09:00:00Z" },
        },
      ]),
    ).toBeNull();
  });

  test("a session brought forward after the link was made is held only until it starts, not for the old link's 24 hours", () => {
    const start = new Date("2026-12-09T11:00:00Z");
    expect(
      payLinkDeadline([link("2026-12-10T09:00:00Z")], start)?.toISOString(),
    ).toBe("2026-12-09T11:00:00.000Z");
    // A start after the link's expiry changes nothing.
    expect(
      payLinkDeadline(
        [link("2026-12-10T09:00:00Z")],
        new Date("2026-12-12T10:00:00Z"),
      )?.toISOString(),
    ).toBe("2026-12-10T09:00:00.000Z");
    // A client at the bank keeps her half hour even past the new start.
    expect(
      payLinkDeadline(
        [link("2026-12-10T09:00:00Z"), checkout("2026-12-09T10:50:00Z")],
        start,
      )?.toISOString(),
    ).toBe("2026-12-09T11:20:00.000Z");
    // No start known: no cap, as before.
    expect(
      payLinkDeadline([link("2026-12-10T09:00:00Z")], null)?.toISOString(),
    ).toBe("2026-12-10T09:00:00.000Z");
  });

  test("it is the latest expiry of any link", () => {
    const deadline = payLinkDeadline([
      link("2026-12-10T09:00:00Z"),
      link("2026-12-11T09:00:00Z"),
      link("2026-12-09T20:00:00Z"),
    ]);
    expect(deadline?.toISOString()).toBe("2026-12-11T09:00:00.000Z");
  });

  test("a client at the bank near the end gets half an hour after opening it", () => {
    const deadline = payLinkDeadline([
      link("2026-12-10T09:00:00Z"),
      checkout("2026-12-10T08:50:00Z"),
    ]);
    expect(deadline?.getTime()).toBe(
      Date.parse("2026-12-10T08:50:00Z") + PAY_LINK_CHECKOUT_GRACE_MS,
    );
    // An earlier checkout does not move it.
    expect(
      payLinkDeadline([
        link("2026-12-10T09:00:00Z"),
        checkout("2026-12-09T10:00:00Z"),
      ])?.toISOString(),
    ).toBe("2026-12-10T09:00:00.000Z");
  });

  test("an entry with an unreadable expiry counts for nothing", () => {
    expect(
      payLinkDeadline([
        {
          channel: "payment",
          event: "payment_link",
          created_at: null,
          payload: { expiresAt: "soon" },
        },
        {
          channel: "payment",
          event: "payment_link",
          created_at: null,
          payload: null,
        },
        {
          channel: "payment",
          event: "payment_link",
          created_at: null,
          payload: { expiresAt: 5 },
        },
      ]),
    ).toBeNull();
  });
});

describe("what a link's order was opened to charge", () => {
  const entry = (payload: unknown, event = "checkout") => ({ event, payload });

  test("the amount of THAT order's checkout entry, in euros to the cent", () => {
    expect(
      checkoutChargeOf(
        [
          entry({ orderId: "111", amountEur: 70 }),
          entry({ orderId: "222", amountEur: 80.999999 }),
        ],
        "222",
      ),
    ).toBe(81);
  });

  test("no entry for the order, another event, or no usable amount: null, never a guess", () => {
    for (const entries of [
      [],
      [entry({ orderId: "111", amountEur: 70 })],
      [entry({ orderId: "222", amountEur: 70 }, "paid")],
      [entry({ orderId: "222" })],
      [entry({ orderId: "222", amountEur: "70" })],
      [entry({ orderId: "222", amountEur: 0 })],
      [entry({ orderId: "222", amountEur: -5 })],
      [entry({ orderId: "222", amountEur: Number.NaN })],
      [entry(null)],
    ]) {
      expect(checkoutChargeOf(entries, "222")).toBeNull();
    }
  });
});
