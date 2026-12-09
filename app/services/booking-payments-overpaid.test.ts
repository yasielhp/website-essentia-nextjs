import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import { formatPrice } from "@/utils/format";
import { refundPatch, refundView } from "@/lib/bookings/refund-rules";
import type { PaymentEntry, RefundBooking } from "@/lib/bookings/refund-rules";
import { bookingMoney, heldEur, ledgerTotals } from "@/lib/payments/ledger";

/**
 * The real `handleBookingPaid` (and the real overpayment recording) when the
 * money that arrives is MORE than the booking costs now: the client opened a
 * bank page at the list price (order O1), came back, applied a coupon and
 * opened another (O2, the price rewritten), then paid the OLD page. The
 * booking stays paid and confirmed; only the excess is owed back, written to
 * the history, shown on the booking's page and told to the office.
 *
 * The database is a flat in-memory booking and history; the mailer, the
 * calendars and the notices are replaced. Modules are put back afterwards:
 * `mock.module` is process-wide.
 */

const O1 = "790098209516"; // the old bank page, at the list price
const O2 = "790098299999"; // the newest checkout, at the discounted price
const OFFICE = "office@example.test";

type Booking = Record<string, unknown>;
let booking: Booking = {};
let history: (PaymentEntry & { channel: string; summary?: string })[] = [];
let sent: { to: string; subject: string; html: string }[] = [];
/** When set, the write hands back this price: the checkout moved it meanwhile. */
let priceAtWrite: number | null = null;
/** When true, confirming is refused: the professional's hour is another's. */
let hourTaken = false;
/** Every `recordBookingEvents` call: the entries written in ONE insert. */
let batches: string[][] = [];
/** What the history held the moment the office's email started to go out. */
let onRecordWhenOfficeMailed: string[] | null = null;

/**
 * A real answer carries only the columns that were asked for: a code path
 * that reads a column it did not select must see it missing, as it would
 * from the database.
 */
function pick(row: Booking, columns: string | null): Booking {
  if (!columns) return { ...row };
  const out: Booking = {};
  for (const name of columns.split(",").map((c) => c.trim())) {
    if (name in row) out[name] = row[name];
  }
  return out;
}

/**
 * A write takes a while to land, as over the network: one nobody awaited has
 * not landed by the time the function returns, which is what a test that reads
 * the history right after it would otherwise never see.
 */
const tick = (ms = 20) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

function chain(table: string): unknown {
  let patch: Record<string, unknown> | null = null;
  let selected: string | null = null;
  const filters: [string, unknown][] = [];
  const within: [string, unknown[]][] = [];
  const result = (): unknown => {
    if (table === "bookings") {
      if (patch) {
        const matches =
          filters.every(([col, v]) => {
            if (col === "id") return true;
            return Number(booking[col] ?? 0) === Number(v);
          }) && within.every(([col, list]) => list.includes(booking[col]));
        if (!matches) return { data: [], error: null };
        if (hourTaken && patch.status === "confirmed") {
          return { data: null, error: { code: "23P01", message: "overlap" } };
        }
        if (priceAtWrite !== null) booking.price_eur = priceAtWrite;
        Object.assign(booking, patch);
        return {
          data: selected ? [pick(booking, selected)] : null,
          error: null,
        };
      }
      return { data: pick(booking, selected), error: null };
    }
    if (table === "booking_events") {
      return {
        data: history.filter((e) => e.channel === "payment"),
        error: null,
      };
    }
    if (table === "profiles") {
      return { data: { email: OFFICE }, error: null };
    }
    return { data: null, error: null };
  };
  const proxy: unknown = new Proxy(() => {}, {
    get(_t, prop) {
      if (prop === "then") {
        return (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) =>
          Promise.resolve(result()).then(ok, bad);
      }
      if (prop === "update") {
        return (p: Record<string, unknown>) => {
          patch = p;
          return proxy;
        };
      }
      if (prop === "select") {
        return (columns?: string) => {
          selected = columns ?? null;
          return proxy;
        };
      }
      if (prop === "eq") {
        return (col: string, v: unknown) => {
          filters.push([col, v]);
          return proxy;
        };
      }
      if (prop === "in") {
        return (col: string, list: unknown[]) => {
          within.push([col, list]);
          return proxy;
        };
      }
      return () => proxy;
    },
    apply: () => proxy,
  });
  return proxy;
}

let clock = 0;
const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  send: { ...(await import("@/emails/send")) },
  record: { ...(await import("@/lib/booking-events/record")) },
  consent: { ...(await import("@/lib/consent/server")) },
  calendar: { ...(await import("@/lib/calendar-sync")) },
  wa: { ...(await import("@/lib/whatsapp/notify")) },
  waClient: { ...(await import("@/lib/whatsapp/notify-client")) },
  staffPaid: { ...(await import("@/lib/bookings/notify-staff-paid")) },
};
let handleBookingPaid: typeof import("./booking-payments.service").handleBookingPaid;

beforeAll(async () => {
  process.env.NEXT_PUBLIC_APP_URL ??= "https://app.example.test";
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => ({ database: { from: (t: string) => chain(t) } }),
  }));
  mock.module("@/emails/send", () => ({
    ...real.send,
    sendEmail: async (m: (typeof sent)[number]) => {
      // The office's email is the slow one: the client's confirmation, which
      // the function awaits later, must not give it time to land unawaited.
      if (m.to === OFFICE) {
        onRecordWhenOfficeMailed = history.map(
          (e) => `${e.channel}/${e.event}`,
        );
      }
      await tick(m.to === OFFICE ? 40 : 0);
      sent.push(m);
      return { error: null, id: "re-1" };
    },
  }));
  type Recorded = {
    channel: string;
    event: string;
    actorRole?: string | null;
    providerId?: string | null;
    payload?: Record<string, unknown> | null;
    status?: string;
    summary: string;
  };
  const write = (e: Recorded) => {
    history.push({
      channel: e.channel,
      event: e.event,
      actor_role: e.actorRole ?? null,
      provider_id: e.providerId ?? null,
      payload: e.payload ?? null,
      status: e.status ?? "done",
      created_at: new Date(Date.UTC(2026, 10, 28, 0, clock++)).toISOString(),
      summary: e.summary,
    });
  };
  mock.module("@/lib/booking-events/record", () => ({
    ...real.record,
    recordBookingEvent: async (e: Recorded) => {
      await tick();
      write(e);
    },
    recordBookingEvents: async (es: Recorded[]) => {
      await tick();
      batches.push(es.map((e) => `${e.channel}/${e.event}`));
      for (const e of es) write(e);
    },
  }));
  mock.module("@/lib/consent/server", () => ({
    ...real.consent,
    pendingConsentUrl: async () => null,
  }));
  mock.module("@/lib/calendar-sync", () => ({
    ...real.calendar,
    pushBookingToCalendars: async () => {},
  }));
  mock.module("@/lib/whatsapp/notify", () => ({
    ...real.wa,
    notifyStaffOnWhatsApp: async () => {},
  }));
  mock.module("@/lib/whatsapp/notify-client", () => ({
    ...real.waClient,
    notifyClientOnWhatsApp: async () => {},
  }));
  mock.module("@/lib/bookings/notify-staff-paid", () => ({
    ...real.staffPaid,
    notifyStaffOfPaidBooking: async () => {},
  }));
  ({ handleBookingPaid } = await import("./booking-payments.service"));
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/emails/send", () => real.send);
  mock.module("@/lib/booking-events/record", () => real.record);
  mock.module("@/lib/consent/server", () => real.consent);
  mock.module("@/lib/calendar-sync", () => real.calendar);
  mock.module("@/lib/whatsapp/notify", () => real.wa);
  mock.module("@/lib/whatsapp/notify-client", () => real.waClient);
  mock.module("@/lib/bookings/notify-staff-paid", () => real.staffPaid);
});

const checkout = (order: string) =>
  ({
    channel: "payment",
    event: "checkout",
    actor_role: "client",
    provider_id: order,
    payload: { orderId: order },
    status: "done",
    created_at: new Date(Date.UTC(2026, 10, 28, 0, clock++)).toISOString(),
  }) as PaymentEntry & { channel: string };

beforeEach(() => {
  // After the coupon: the newest checkout (O2) rewrote the price to 63.
  booking = {
    id: "b-1",
    first_name: "Ana",
    last_name: "García",
    email: "ana@example.test",
    service_title: "Manual Therapies",
    date: "2026-12-15",
    time: "10:00",
    duration: "60 min",
    price_eur: 63,
    amount_paid_eur: 0,
    payment_status: "pending",
    payment_mode: "full",
    status: "pending",
    stripe_session_id: O2,
    balance_settled_method: null,
    contact_id: null,
    staff_id: null,
  };
  history = [checkout(O1), checkout(O2)];
  sent = [];
  priceAtWrite = null;
  hourTaken = false;
  batches = [];
  onRecordWhenOfficeMailed = null;
});

const payments = (event: string) =>
  history.filter((e) => e.channel === "payment" && e.event === event);
const office = () => sent.filter((m) => m.to === OFFICE);
const asView = (isAdmin = true) =>
  refundView(booking as Parameters<typeof refundView>[0], history, isAdmin);

describe("the old bank page paid after a coupon lowered the price", () => {
  test("the booking stays paid and confirmed, and only the excess is owed", async () => {
    await handleBookingPaid("b-1", 7000, O1);

    expect(booking).toMatchObject({
      payment_status: "paid",
      status: "confirmed",
      amount_paid_eur: 70,
      stripe_session_id: O1,
    });

    const paid = payments("paid");
    expect(paid).toHaveLength(1);
    expect(paid[0]).toMatchObject({
      provider_id: O1,
      payload: { orderId: O1, amountEur: 70 },
    });

    // The words, in the history.
    const overpaid = payments("overpaid");
    expect(overpaid).toHaveLength(1);
    expect(overpaid[0]!.provider_id).toBe(O1);
    expect(overpaid[0]!.payload).toEqual({
      orderId: O1,
      paidEur: 70,
      priceEur: 63,
      overpaidEur: 7,
    });
    expect(overpaid[0]!.summary).toContain(
      `Pago de ${formatPrice(70, "es")} sobre un precio de ${formatPrice(63, "es")}: sobran ${formatPrice(7, "es")}`,
    );

    // ONE debt, for the excess alone, on the order that was paid; not a
    // duplicate, which is the whole second payment.
    const owed = payments("refund_owed");
    expect(owed).toHaveLength(1);
    expect(owed[0]).toMatchObject({
      provider_id: O1,
      payload: { amountEur: 7, orderId: O1, reason: "overpaid" },
    });
    expect(owed[0]!.payload).not.toHaveProperty("duplicate");
    expect(payments("duplicate")).toEqual([]);
  });

  test("the office is told what to return, under which order, and that the booking stays", async () => {
    await handleBookingPaid("b-1", 7000, O1);

    expect(office()).toHaveLength(1);
    // The office hears of it only once the payment and its excess are on
    // record: the order it is told to return is already in the history.
    expect(onRecordWhenOfficeMailed).toEqual([
      "payment/checkout",
      "payment/checkout",
      "payment/paid",
      "payment/overpaid",
      "payment/refund_owed",
    ]);
    expect(office()[0]!.subject).toBe(
      `Reembolso pendiente (pagó de más) — ${formatPrice(7, "es")} · Ana García`,
    );
    const html = office()[0]!.html;
    expect(html).toContain(O1);
    expect(html).toContain("SIGUE pagada y confirmada");
    expect(html).toContain(formatPrice(70, "es"));
    expect(html).toContain(formatPrice(63, "es"));
    expect(html).not.toContain("Esta reserva se pagó online y se ha cancelado");
    // And the client is sent her confirmation, as for any paid booking.
    expect(sent.filter((m) => m.to === "ana@example.test")).toHaveLength(1);
  });

  test("the booking's page shows the excess as the refund owed, and the ledger waits until it is returned", async () => {
    await handleBookingPaid("b-1", 7000, O1);

    const view = asView();
    expect(view).toMatchObject({
      orderId: O1,
      onlineEur: 70,
      state: { kind: "owed", amountEur: 7, overpaid: true },
      canMark: true,
      markableNowEur: 7,
    });
    expect(view.duplicates).toEqual([]);
    // Nothing changes before it is marked: what is held is what was paid.
    expect(heldEur(booking as Parameters<typeof heldEur>[0])).toBe(70);
    // Staff see it; only an administrator marks it.
    expect(asView(false)).toMatchObject({
      state: { kind: "owed", amountEur: 7, overpaid: true },
      canMark: false,
    });
  });

  test("the ledger counts the whole payment until the excess is returned, and only the price after", async () => {
    await handleBookingPaid("b-1", 7000, O1);
    const income = (b: Booking) =>
      ledgerTotals([bookingMoney(b as Parameters<typeof bookingMoney>[0])])
        .revenue;

    // Not touched before an administrator marks it: what was paid is held.
    expect(income(booking)).toBe(70);
    expect(heldEur(booking as Parameters<typeof heldEur>[0])).toBe(70);

    // What "Marcar como reembolsado" writes for the excess: the amount goes
    // down to the price, the booking stays paid and confirmed.
    const after = {
      ...booking,
      ...refundPatch(booking as unknown as RefundBooking, 7, 0),
    };
    expect(after).toMatchObject({
      payment_status: "paid",
      status: "confirmed",
      amount_paid_eur: 63,
    });
    expect(income(after)).toBe(63);
    expect(heldEur(after as Parameters<typeof heldEur>[0])).toBe(63);
  });

  test("she also pays the NEWEST page: that one is a duplicate, owed whole on its own order, and the excess stays owed", async () => {
    await handleBookingPaid("b-1", 7000, O1);
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    await handleBookingPaid("b-1", 6300, O2);
    quiet.mockRestore();

    expect(payments("duplicate")).toHaveLength(1);
    const view = asView();
    expect(view.duplicates).toEqual([
      { orderId: O2, amountEur: 63, owedEur: 63 },
    ]);
    expect(view.state).toEqual({ kind: "owed", amountEur: 7, overpaid: true });
    // Still exactly one excess entry: the duplicate path wrote none.
    expect(
      payments("refund_owed").filter((e) => e.payload?.reason === "overpaid"),
    ).toHaveLength(1);
    expect(booking.amount_paid_eur).toBe(70);
  });

  test("Redsys repeating the notification records nothing more", async () => {
    await handleBookingPaid("b-1", 7000, O1);
    const before = { history: history.length, sent: sent.length };

    await handleBookingPaid("b-1", 7000, O1);
    await handleBookingPaid("b-1", 7000, O1);

    expect(history).toHaveLength(before.history);
    expect(sent).toHaveLength(before.sent);
    expect(payments("refund_owed")).toHaveLength(1);
    expect(payments("overpaid")).toHaveLength(1);
  });

  test("the same order authorised twice at once is still one debt", async () => {
    await Promise.all([
      handleBookingPaid("b-1", 7000, O1),
      handleBookingPaid("b-1", 7000, O1),
    ]);
    expect(payments("paid")).toHaveLength(1);
    expect(payments("refund_owed")).toHaveLength(1);
    expect(office()).toHaveLength(1);
  });
});

describe("the payment and its excess are one write", () => {
  test("the payment, the words and the debt go into the history in ONE insert", async () => {
    await handleBookingPaid("b-1", 7000, O1);
    expect(batches).toEqual([
      ["payment/paid", "payment/overpaid", "payment/refund_owed"],
    ]);
  });

  test("an ordinary payment is written as it always was: one entry, no batch", async () => {
    await handleBookingPaid("b-1", 6300, O2);
    expect(batches).toEqual([]);
    expect(payments("paid")).toHaveLength(1);
  });

  test("a debt already on record for this order is not written twice, nor the office told again", async () => {
    // Its payment entry is not there (the write that carried it was lost),
    // but the debt of this very order is: the order is owed once, ever.
    history.push({
      channel: "payment",
      event: "refund_owed",
      actor_role: "system",
      provider_id: O1,
      payload: { amountEur: 7, orderId: O1, reason: "overpaid", priceEur: 63 },
      created_at: "2026-11-28T09:00:00Z",
    } as PaymentEntry & { channel: string });
    await handleBookingPaid("b-1", 7000, O1);

    expect(
      payments("refund_owed").filter((e) => e.payload?.reason === "overpaid"),
    ).toHaveLength(1);
    expect(payments("overpaid")).toEqual([]);
    expect(office()).toEqual([]);
    expect(payments("paid")).toHaveLength(1);
  });
});

describe("a price that went UP after the order was opened", () => {
  test("paying the old, lower amount is a shortfall as it always was: partly paid, nothing owed back", async () => {
    // Opened at 63, then the price became 70: 63 arrives for a full-mode
    // booking. It is read as partly paid (`deposit_paid`), as before; the
    // webhook flags only money ABOVE the price.
    booking.price_eur = 70;
    await handleBookingPaid("b-1", 6300, O1);
    expect(booking).toMatchObject({
      payment_status: "deposit_paid",
      amount_paid_eur: 63,
    });
    expect(payments("overpaid")).toEqual([]);
    expect(payments("refund_owed")).toEqual([]);
    expect(office()).toEqual([]);
    expect(asView().canMark).toBe(false);
  });
});

describe("the amount is judged in cents against the price", () => {
  test("paid exactly the price: nothing is owed, nobody is told", async () => {
    await handleBookingPaid("b-1", 6300, O2);
    expect(booking).toMatchObject({
      payment_status: "paid",
      status: "confirmed",
    });
    expect(payments("overpaid")).toEqual([]);
    expect(payments("refund_owed")).toEqual([]);
    expect(office()).toEqual([]);
    expect(asView().state).toEqual({ kind: "none" });
  });

  test("one cent more is owed back", async () => {
    await handleBookingPaid("b-1", 6301, O1);
    expect(payments("refund_owed")[0]!.payload).toMatchObject({
      amountEur: 0.01,
      reason: "overpaid",
    });
    expect(office()[0]!.subject).toContain(formatPrice(0.01, "es"));
  });

  test("64,10 against 63 is owed as exactly 1,10", async () => {
    await handleBookingPaid("b-1", 6410, O1);
    const owed = payments("refund_owed")[0]!;
    expect(owed.payload).toMatchObject({ amountEur: 1.1, priceEur: 63 });
    expect(payments("overpaid")[0]!.payload).toMatchObject({
      overpaidEur: 1.1,
    });
    expect(payments("overpaid")[0]!.summary).toContain(
      `sobran ${formatPrice(1.1, "es")}`,
    );
  });

  test("less than the price (a deposit, a partial payment) is not an excess and keeps its state", async () => {
    booking.price_eur = 130;
    booking.payment_mode = "deposit";
    await handleBookingPaid("b-1", 6500, O1);
    expect(booking).toMatchObject({
      payment_status: "deposit_paid",
      amount_paid_eur: 65,
    });
    expect(payments("overpaid")).toEqual([]);
    expect(payments("refund_owed")).toEqual([]);
    expect(office()).toEqual([]);
    expect(asView().canMark).toBe(false);
  });

  test("a booking with no price (an old row) is never flagged, whatever it was paid", async () => {
    for (const price of [null, 0]) {
      history = [];
      sent = [];
      booking = {
        ...booking,
        price_eur: price,
        amount_paid_eur: 0,
        payment_status: "pending",
        status: "pending",
      };
      await handleBookingPaid("b-1", 5000, O1);
      expect(booking.payment_status).toBe("paid");
      expect(payments("overpaid")).toEqual([]);
      expect(payments("refund_owed")).toEqual([]);
      expect(office()).toEqual([]);
    }
  });

  test("the price at the moment of the WRITE decides: the checkout moved it after the read", async () => {
    // Read at 70 (so 70 paid is exact), but by the time the update lands the
    // checkout has set it to 63.
    booking.price_eur = 70;
    priceAtWrite = 63;
    await handleBookingPaid("b-1", 7000, O1);
    expect(payments("refund_owed")[0]!.payload).toMatchObject({
      amountEur: 7,
      priceEur: 63,
    });

    // And the other way round: read at 63, written at 70, nothing is owed.
    history = [];
    sent = [];
    booking = {
      ...booking,
      price_eur: 63,
      amount_paid_eur: 0,
      payment_status: "pending",
      status: "pending",
    };
    priceAtWrite = 70;
    await handleBookingPaid("b-1", 7000, O1);
    expect(payments("refund_owed")).toEqual([]);
  });
});

describe("money for an hour that is no longer hers", () => {
  test("the WHOLE payment is owed as before; no excess is split out of it", async () => {
    booking.status = "draft";
    hourTaken = true;
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    await handleBookingPaid("b-1", 7000, O1);
    quiet.mockRestore();

    expect(booking).toMatchObject({
      status: "draft",
      payment_status: "paid",
      amount_paid_eur: 70,
    });
    const owed = payments("refund_owed");
    expect(owed).toHaveLength(1);
    expect(owed[0]!.payload).toMatchObject({
      amountEur: 70,
      reason: "slot_taken",
    });
    expect(payments("overpaid")).toEqual([]);
  });
});

describe("a booking that was cancelled for not paying in time", () => {
  test("the money wins, the booking comes back confirmed, and the excess is owed all the same", async () => {
    booking.status = "cancelled";
    await handleBookingPaid("b-1", 7000, O1);
    expect(booking).toMatchObject({
      status: "confirmed",
      payment_status: "paid",
    });
    expect(payments("paid")[0]!.summary).toContain("la reserva había caducado");
    expect(payments("refund_owed")).toHaveLength(1);
    expect(asView().state).toEqual({
      kind: "owed",
      amountEur: 7,
      overpaid: true,
    });
  });

  test("the office is told as for any overpayment, and the entries go in one insert", async () => {
    booking.status = "cancelled";
    await handleBookingPaid("b-1", 7000, O1);

    expect(batches).toEqual([
      ["payment/paid", "payment/overpaid", "payment/refund_owed"],
    ]);
    expect(office()).toHaveLength(1);
    expect(office()[0]!.subject).toBe(
      `Reembolso pendiente (pagó de más) — ${formatPrice(7, "es")} · Ana García`,
    );
    expect(office()[0]!.html).toContain(O1);
    expect(office()[0]!.html).toContain("SIGUE pagada y confirmada");
    // The booking really is confirmed by then: what the email says is true.
    expect(booking.status).toBe("confirmed");
    // And the office hears of it only once the excess is on record.
    expect(onRecordWhenOfficeMailed).toEqual([
      "payment/checkout",
      "payment/checkout",
      "payment/paid",
      "payment/overpaid",
      "payment/refund_owed",
    ]);
  });
});

describe("a booking the team made, paid through its payment link", () => {
  // The desk booking keeps the centre's price (100) until money arrives: the
  // checkout of a link does not rewrite it, so a client who leaves the bank
  // and pays at the counter is charged that. The link's order was opened at
  // the online price (81), and that is what the payment is judged against.
  const deskLink = () => {
    booking = {
      ...booking,
      created_by_role: "admin",
      price_eur: 100,
      payment_mode: "none",
      stripe_session_id: O1,
    };
    history = [{ ...checkout(O1), payload: { orderId: O1, amountEur: 81 } }];
  };

  test("it is judged against what the link's order charged, which becomes its price: paid in full, never owing the centre's price", async () => {
    deskLink();
    await handleBookingPaid("b-1", 8100, O1);
    expect(booking).toMatchObject({
      payment_status: "paid",
      status: "confirmed",
      amount_paid_eur: 81,
      price_eur: 81,
      payment_mode: "full",
    });
    expect(payments("overpaid")).toEqual([]);
    expect(payments("refund_owed")).toEqual([]);
  });

  test("with no entry for that order nothing is invented: the stored price stands, as before", async () => {
    deskLink();
    history = [];
    await handleBookingPaid("b-1", 8100, O1);
    expect(booking.price_eur).toBe(100);
    expect(booking.payment_status).not.toBe("paid");
  });

  test("a web booking is never re-priced from its history: its checkout already wrote the price", async () => {
    booking = { ...booking, created_by_role: "client", stripe_session_id: O1 };
    history = [{ ...checkout(O1), payload: { orderId: O1, amountEur: 70 } }];
    await handleBookingPaid("b-1", 7000, O1);
    // Still 63 (the coupon's price): the 7 € over it are the excess, as above.
    expect(booking.price_eur).toBe(63);
    expect(payments("overpaid")).toHaveLength(1);
  });
});
