import { describe, expect, test } from "bun:test";
import { ledgerTotals } from "./ledger";
import {
  bonusRow,
  bookingRow,
  giftRows,
  isLedgerBooking,
  membershipRow,
  registrationRow,
  type BookingSource,
  type PaidWith,
  type GiftSource,
} from "./ledger-rows";

/**
 * Every way money (or a session) moves, and the line it leaves in the ledger.
 * Money is counted once: in the sale of a bonus or a gift card, never again in
 * the booking that uses it.
 */

const booking = (over: Partial<BookingSource> = {}): BookingSource => ({
  id: "b",
  contact_id: null,
  service_id: "manual-therapies",
  service_title: "Manual Therapies",
  duration: "50 min",
  first_name: "Ana",
  last_name: "García",
  email: "ana@example.com",
  created_by_role: "client",
  date: "2027-01-10",
  status: "confirmed",
  payment_status: "paid",
  payment_mode: "full",
  price_eur: 70,
  amount_paid_eur: 70,
  created_at: "2026-12-25T10:00:00Z",
  stripe_session_id: "1234",
  ...over,
});

const prepaid = { amount_paid_eur: 0, stripe_session_id: null };

const BOOKINGS: [
  string,
  Partial<BookingSource>,
  {
    amount: number | null;
    list?: number;
    owed?: number;
    status: string;
    paidWith: PaidWith | null;
  },
][] = [
  [
    "paid on the website",
    {},
    { amount: 70, status: "completed", paidWith: "online" },
  ],
  [
    "session drawn from a bonus",
    { ...prepaid, payment_mode: "bonus" },
    { amount: 0, list: 70, status: "completed", paidWith: "bonus" },
  ],
  [
    "gift card redeemed",
    { ...prepaid, payment_mode: "gift" },
    { amount: 0, list: 70, status: "completed", paidWith: "gift" },
  ],
  [
    "given away",
    { ...prepaid, payment_mode: "free" },
    { amount: 0, list: 70, status: "completed", paidWith: "free" },
  ],
  [
    "cash at the desk",
    { balance_settled_method: "cash", stripe_session_id: null },
    { amount: 70, status: "completed", paidWith: "cash" },
  ],
  [
    "card at the desk",
    { balance_settled_method: "card", stripe_session_id: null },
    { amount: 70, status: "completed", paidWith: "card" },
  ],
  [
    "nothing taken yet",
    { ...prepaid, payment_mode: "none", payment_status: "pending" },
    { amount: 0, list: 70, owed: 70, status: "pending", paidWith: null },
  ],
  [
    "cancelled before paying",
    {
      ...prepaid,
      status: "cancelled",
      payment_status: "pending",
    },
    { amount: 0, list: 70, status: "cancelled", paidWith: null },
  ],
  [
    "cancelled, given away",
    { ...prepaid, status: "cancelled", payment_mode: "free" },
    { amount: 0, list: 70, status: "cancelled", paidWith: "free" },
  ],
  [
    "cancelled and refunded",
    { status: "cancelled", payment_status: "refunded" },
    { amount: 70, status: "refunded", paidWith: "online" },
  ],
  [
    "cancelled, the money kept",
    { status: "cancelled" },
    { amount: 70, status: "completed", paidWith: "online" },
  ],
];

describe("a booking's line", () => {
  test.each(BOOKINGS)("%s", (_path, over, expected) => {
    const row = bookingRow(booking(over));
    expect({
      amount: row.amount,
      owed: row.owed,
      status: row.status,
      paidWith: row.paidWith ?? null,
    }).toEqual({
      amount: expected.amount,
      owed: expected.owed ?? 0,
      status: expected.status,
      paidWith: expected.paidWith,
    });
    if (expected.list !== undefined) expect(row.listAmount).toBe(expected.list);
  });

  test("an old booking keeps the figure it always had", () => {
    const row = bookingRow(
      booking({
        payment_mode: null,
        payment_status: "pending",
        amount_paid_eur: 0,
        stripe_session_id: null,
      }),
    );
    expect(row).toMatchObject({ amount: 70, status: "completed", owed: 0 });
  });

  const use = {
    booking_id: "b",
    code: "VERANO",
    list_cents: 7000,
    discount_cents: 700,
    final_cents: 6300,
  };

  test("a coupon shows the price, what came off and what was collected", () => {
    const row = bookingRow(
      booking({ price_eur: 63, amount_paid_eur: 63, coupon_id: "c" }),
      use,
    );
    expect(row.amount).toBe(63);
    expect(row.coupon).toEqual({
      code: "VERANO",
      listEur: 70,
      discountEur: 7,
    });
  });

  test("a use left behind by a coupon the booking no longer has says nothing", () => {
    expect(bookingRow(booking({ coupon_id: null }), use).coupon).toBeNull();
    expect(bookingRow(booking({ coupon_id: "c" }), use).coupon).toBeNull();
  });

  test("a form left before paying is not a transaction; a paid one is", () => {
    const draft = { status: "draft", payment_status: "pending" };
    expect(isLedgerBooking(booking({ ...draft, amount_paid_eur: 0 }))).toBe(
      false,
    );
    expect(
      isLedgerBooking(booking({ status: "draft", amount_paid_eur: 70 })),
    ).toBe(true);
    expect(isLedgerBooking(booking({ status: "cancelled" }))).toBe(true);
  });
});

const card = (over: Partial<GiftSource> = {}): GiftSource => ({
  id: "g",
  status: "paid",
  treatment_name: "Espira",
  price_cents: 7000,
  amount_paid_cents: 7000,
  paid_method: null,
  sender_name: "Ana",
  sender_email: "ana@example.com",
  recipient_name: "Lucía",
  recipient_email: "lucia@example.com",
  paid_at: "2026-12-25T10:00:00Z",
  redeemed_at: null,
  redeemed_booking_id: null,
  ...over,
});

describe("a gift card's lines", () => {
  test("bought on the website", () => {
    expect(giftRows(card())).toEqual([
      expect.objectContaining({
        type: "gift",
        amount: 70,
        status: "completed",
        paidWith: "online",
        reservedBy: "anonymous",
      }),
    ]);
  });

  test("sold at the desk, and given away there", () => {
    expect(giftRows(card({ paid_method: "cash" }))[0]).toMatchObject({
      amount: 70,
      paidWith: "cash",
    });
    expect(
      giftRows(card({ paid_method: "free", amount_paid_cents: 0 }))[0],
    ).toMatchObject({ amount: 0, listAmount: 70, paidWith: "free" });
  });

  test("an order never paid is no line; a cancelled card counts nothing", () => {
    expect(giftRows(card({ status: "pending", paid_at: null }))).toEqual([]);
    expect(giftRows(card({ status: "failed", paid_at: null }))).toEqual([]);
    const [row] = giftRows(card({ status: "cancelled" }));
    expect(row!.status).toBe("cancelled");
    expect(ledgerTotals([row!]).revenue).toBe(0);
  });

  test("redeemed with no booking, the use has its own line of 0 €", () => {
    const rows = giftRows(
      card({ status: "redeemed", redeemed_at: "2027-01-02T10:00:00Z" }),
    );
    expect(rows.map((r) => [r.type, r.amount, r.client])).toEqual([
      ["gift", 70, "Ana"],
      ["giftUse", 0, "Lucía"],
    ]);
    expect(ledgerTotals(rows).revenue).toBe(70);
  });

  test("a difference paid to change its treatment is income of its own day and means; the sale stays what it was", () => {
    const change = {
      id: "ch",
      gift_card_id: "g",
      from_name: "Suero",
      to_name: "Espira",
      extra_cents: 2500,
      paid_method: "cash" as const,
      created_at: "2027-01-02T10:00:00Z",
    };
    const free = { ...change, id: "ch2", paid_method: "free" as const };
    const none = { ...change, id: "ch3", extra_cents: 0, paid_method: null };
    const rows = giftRows(card(), [change, free, none]);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ type: "gift", title: "Suero", amount: 70 });
    expect(rows[1]).toMatchObject({
      type: "giftExtra",
      id: "ch",
      title: "Espira",
      amount: 25,
      paidWith: "cash",
      created_at: "2027-01-02T10:00:00Z",
    });
    expect(rows[2]).toMatchObject({ amount: 0, listAmount: 25 });
    expect(ledgerTotals(rows).revenue).toBe(95);
    // Cancelled, none of it counts.
    expect(
      ledgerTotals(giftRows(card({ status: "cancelled" }), [change])).revenue,
    ).toBe(0);
  });

  test("redeemed for a booking, the booking is the line of the use", () => {
    expect(
      giftRows(card({ status: "redeemed", redeemed_booking_id: "b" })),
    ).toHaveLength(1);
  });
});

const bonus = {
  id: "v",
  contact_id: "c",
  sessions_total: 5,
  price_eur: "450.00",
  purchased_at: "2026-12-25",
  created_at: "2026-12-25T10:00:00Z",
};

describe("the other lines", () => {
  test("a bonus sold, on the website or at the desk, is income at its price", () => {
    for (const [method, soldBy] of [
      ["online", "anonymous"],
      ["cash", "staff"],
    ] as const) {
      expect(bonusRow({ ...bonus, paid_method: method }, soldBy)).toMatchObject(
        { amount: 450, paidWith: method, reservedBy: soldBy },
      );
    }
  });

  test("a bonus given away collects 0 and keeps its price", () => {
    expect(bonusRow({ ...bonus, paid_method: "free" }, "admin")).toMatchObject({
      amount: 0,
      listAmount: 450,
      paidWith: "free",
    });
  });

  test("a voided bonus is listed as cancelled and counts no income", () => {
    const row = bonusRow(
      { ...bonus, paid_method: "cash", voided_at: "2026-12-25T10:00:00Z" },
      "admin",
    );
    expect(row.status).toBe("cancelled");
    expect(ledgerTotals([row]).revenue).toBe(0);
  });

  test("memberships, races and courses are listed with no money", () => {
    const base = {
      id: "x",
      contact_id: null,
      created_at: "2026-12-25T10:00:00Z",
    };
    const rows = [
      membershipRow({
        ...base,
        plan: "Club",
        status: "active",
        start_date: null,
      }),
      registrationRow("race", { ...base, title: "10K" }),
      registrationRow("education", { ...base, title: "Curso" }),
    ];
    expect(rows.map((r) => r.amount)).toEqual([null, null, null]);
    expect(ledgerTotals(rows).revenue).toBe(0);
  });

  test("a bonus and the five sessions drawn from it count the money once", () => {
    const sessions = Array.from({ length: 5 }, () =>
      bookingRow(booking({ ...prepaid, payment_mode: "bonus" })),
    );
    const totals = ledgerTotals([
      bonusRow({ ...bonus, paid_method: "cash" }, "staff"),
      ...sessions,
    ]);
    expect(totals).toMatchObject({ revenue: 450, owed: 0 });
  });
});
