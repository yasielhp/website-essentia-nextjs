import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  setSystemTime,
  test,
} from "bun:test";
import { formatPrice } from "@/utils/format";

/**
 * The real cancellation by link, with the database, the mailer, the history,
 * the calendars and the staff WhatsApp replaced. The clock is set by hand: the
 * 24-hour limit is read in the Canaries' own time, and the server runs in UTC.
 *
 * The modules are put back afterwards: `mock.module` is process-wide.
 */

type Ctx = { table: string; ops: string[] };

let bookingRow: Record<string, unknown> = {};
let bookingUpdates = 0;
/** False when the conditional UPDATE matches nothing: another tab got there first. */
let updateMatches = true;
/** The filters the cancelling UPDATE was conditioned on. */
let updateOps: string[] = [];
let sent: { to: string; subject: string; html: string }[] = [];
let recorded: { event?: string; channel?: string; summary?: string }[] = [];
/** The booking's `payment` entries, as `booking_events` answers them. */
let paymentEntries: Record<string, unknown>[] = [];

function resolveDb({ table, ops }: Ctx): unknown {
  if (table === "booking_events") return { data: paymentEntries, error: null };
  if (table === "profiles") {
    return { data: { email: "office@example.test" }, error: null };
  }
  if (table === "bookings") {
    if (ops.includes("update")) {
      bookingUpdates += 1;
      updateOps = ops;
      return { data: updateMatches ? [{ id: "b-1" }] : [], error: null };
    }
    return ops.includes("maybeSingle") || ops.includes("single")
      ? { data: bookingRow, error: null }
      : { data: [bookingRow], error: null };
  }
  return { data: null, error: null };
}

function chain(ctx: Ctx): unknown {
  const proxy: unknown = new Proxy(() => {}, {
    get(_t, prop) {
      if (prop === "then") {
        return (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) =>
          Promise.resolve(resolveDb(ctx)).then(ok, bad);
      }
      return (...args: unknown[]) => {
        ctx.ops.push(
          prop === "neq" ? `neq:${args.map(String).join("=")}` : String(prop),
        );
        return proxy;
      };
    },
    apply: () => proxy,
  });
  return proxy;
}

const fakeAdmin = {
  getAdminClient: () => ({
    database: { from: (table: string) => chain({ table, ops: [] }) },
  }),
};

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  send: { ...(await import("@/emails/send")) },
  record: { ...(await import("@/lib/booking-events/record")) },
  propagate: { ...(await import("@/lib/calendar-propagate")) },
  wa: { ...(await import("@/lib/whatsapp/notify")) },
};

let actions: typeof import("./booking-cancellation");
const ORIGINAL_TZ = process.env.TZ;

beforeAll(async () => {
  // The production server's clock: the bug was reading the booking's hour in it.
  process.env.TZ = "UTC";
  mock.module("@/lib/insforge-admin", () => fakeAdmin);
  mock.module("@/emails/send", () => ({
    ...real.send,
    sendEmail: async (m: { to: string; subject: string; html: string }) => {
      sent.push(m);
      return { error: null, id: "re-1" };
    },
  }));
  mock.module("@/lib/booking-events/record", () => ({
    ...real.record,
    recordBookingEvent: async (e: (typeof recorded)[number]) => {
      recorded.push(e);
    },
    recordBookingEvents: async (es: typeof recorded) => {
      recorded.push(...es);
    },
  }));
  mock.module("@/lib/calendar-propagate", () => ({
    ...real.propagate,
    removeBookingFromCalendars: async () => {},
  }));
  mock.module("@/lib/whatsapp/notify", () => ({
    ...real.wa,
    notifyStaffOnWhatsApp: async () => {},
  }));
  actions = await import("./booking-cancellation");
});

afterAll(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/emails/send", () => real.send);
  mock.module("@/lib/booking-events/record", () => real.record);
  mock.module("@/lib/calendar-propagate", () => real.propagate);
  mock.module("@/lib/whatsapp/notify", () => real.wa);
});

beforeEach(() => {
  bookingUpdates = 0;
  updateMatches = true;
  updateOps = [];
  sent = [];
  recorded = [];
  paymentEntries = [];
  bookingRow = {
    id: "b-1",
    service_id: "svc-1",
    service_title: "Drenaje linfático",
    // As the database returns a `date` column.
    date: "2026-07-15T00:00:00.000Z",
    time: "10:00",
    duration: "60 min",
    status: "confirmed",
    first_name: "Ana",
    last_name: "García",
    email: "ana@example.test",
    staff_id: null,
    service_tiers: { label: "Sesión individual" },
  };
});

afterEach(() => {
  setSystemTime();
});

describe("the 24-hour limit of the cancellation link, in summer", () => {
  // 10:00 in the Canaries on 15 July is 09:00 UTC.

  test("23 hours before (10:00 UTC the day before) it is too late", async () => {
    setSystemTime(new Date("2026-07-14T10:00:00Z"));
    const page = await actions.fetchCancellableBooking("tok");
    expect(page?.cancellable).toBe(false);
    const res = await actions.cancelBookingByToken("tok", "es");
    expect(res).toEqual({ ok: false, reason: "too_late" });
    expect(bookingUpdates).toBe(0);
    expect(sent).toHaveLength(0);
  });

  test("exactly 24 hours before it still cancels", async () => {
    setSystemTime(new Date("2026-07-14T09:00:00Z"));
    const page = await actions.fetchCancellableBooking("tok");
    expect(page?.cancellable).toBe(true);
    const res = await actions.cancelBookingByToken("tok", "es");
    expect(res.ok).toBe(true);
    expect(bookingUpdates).toBe(1);
  });
});

describe("the 24-hour limit of the cancellation link, in winter", () => {
  test("is the same hour by the wall clock, a day before", async () => {
    bookingRow = { ...bookingRow, date: "2026-01-15" };
    setSystemTime(new Date("2026-01-14T10:00:00Z"));
    expect((await actions.fetchCancellableBooking("tok"))?.cancellable).toBe(
      true,
    );
    setSystemTime(new Date("2026-01-14T10:01:00Z"));
    expect((await actions.fetchCancellableBooking("tok"))?.cancellable).toBe(
      false,
    );
  });
});

/** `100,00 €`, with the narrow space Intl puts before the sign. */
const EUR100 = formatPrice(100, "es");

describe("the refund promised by the cancellation link", () => {
  const paidOnline = () => {
    bookingRow = {
      ...bookingRow,
      payment_status: "paid",
      payment_mode: "full",
      amount_paid_eur: "100.00",
      stripe_session_id: "790098209516",
      balance_settled_method: null,
    };
    paymentEntries = [
      {
        event: "paid",
        actor_role: "system",
        provider_id: "790098209516",
        payload: { amountEur: 100 },
        created_at: "2026-07-01T10:00:00Z",
      },
    ];
  };

  test("a booking paid online, cancelled two days before, is owed back in full", async () => {
    paidOnline();
    setSystemTime(new Date("2026-07-13T09:00:00Z"));

    const page = await actions.fetchCancellableBooking("tok");
    expect(page?.refundEur).toBe(100);

    const res = await actions.cancelBookingByToken("tok", "es");
    expect(res).toEqual({
      ok: true,
      refundEur: 100,
      bonusReturned: false,
      giftReturned: false,
    });

    const owed = recorded.find(
      (e) => e.channel === "payment" && e.event === "refund_owed",
    );
    expect(owed?.summary).toBe(
      `Reembolso pendiente · ${EUR100} · pedido 790098209516 · cancelada con 48 h de antelación`,
    );

    // The client's acknowledgement and, apart, the office's notice.
    const office = sent.find((m) =>
      m.subject.startsWith("Reembolso pendiente"),
    );
    expect(office?.to).toBe("office@example.test");
    expect(office?.subject).toBe(
      `Reembolso pendiente — ${EUR100} · Ana García`,
    );
    expect(office?.html).toContain("790098209516");
    expect(office?.html).toContain("/dashboard/bookings/b-1");
    expect(sent.some((m) => m.to === "ana@example.test")).toBe(true);
  });

  test("a booking with nothing paid online promises nothing and writes nothing about money", async () => {
    setSystemTime(new Date("2026-07-13T09:00:00Z"));
    expect(
      (await actions.fetchCancellableBooking("tok"))?.refundEur,
    ).toBeNull();
    const res = await actions.cancelBookingByToken("tok", "es");
    expect(res).toEqual({
      ok: true,
      refundEur: null,
      bonusReturned: false,
      giftReturned: false,
    });
    expect(recorded.some((e) => e.channel === "payment")).toBe(false);
    expect(sent.map((m) => m.to)).toEqual(["ana@example.test"]);
  });

  test("a session drawn from a bonus is not refunded here", async () => {
    paidOnline();
    bookingRow = { ...bookingRow, payment_mode: "bonus" };
    setSystemTime(new Date("2026-07-13T09:00:00Z"));
    const res = await actions.cancelBookingByToken("tok", "es");
    expect(res.refundEur).toBeNull();
    expect(recorded.some((e) => e.event === "refund_owed")).toBe(false);
  });

  test("inside the last 24 hours the page promises nothing and cannot cancel", async () => {
    paidOnline();
    setSystemTime(new Date("2026-07-14T10:00:00Z"));
    const page = await actions.fetchCancellableBooking("tok");
    expect(page?.cancellable).toBe(false);
    expect(page?.refundEur).toBeNull();
    expect((await actions.cancelBookingByToken("tok", "es")).ok).toBe(false);
    expect(recorded).toEqual([]);
  });
});

describe("two tabs cancelling at once", () => {
  test("the write is conditioned on the booking not being cancelled yet", async () => {
    setSystemTime(new Date("2026-07-13T09:00:00Z"));
    await actions.cancelBookingByToken("tok", "es");
    expect(updateOps).toContain("neq:status=cancelled");
  });

  test("the one that loses writes nothing more and sends nothing", async () => {
    setSystemTime(new Date("2026-07-13T09:00:00Z"));
    updateMatches = false;
    const res = await actions.cancelBookingByToken("tok", "es");
    expect(res).toEqual({ ok: false, reason: "already" });
    expect(recorded).toEqual([]);
    expect(sent).toEqual([]);
  });
});

describe("one moment for the window and the refund", () => {
  test("a click at exactly 24 hours is cancelled AND refunded, however long the call takes", async () => {
    bookingRow = {
      ...bookingRow,
      payment_status: "paid",
      payment_mode: "full",
      amount_paid_eur: "100.00",
      stripe_session_id: "790098209516",
      balance_settled_method: null,
    };
    paymentEntries = [
      {
        event: "paid",
        actor_role: "system",
        provider_id: "790098209516",
        payload: { amountEur: 100 },
        created_at: "2026-07-01T10:00:00Z",
      },
    ];
    // 24 h 00 min before; the clock moves on while the call runs.
    setSystemTime(new Date("2026-07-14T09:00:00Z"));
    const realNow = Date.now;
    let calls = 0;
    Date.now = () => realNow() + (calls++ > 0 ? 60_000 : 0);
    try {
      const res = await actions.cancelBookingByToken("tok", "es");
      expect(res).toEqual({
        ok: true,
        refundEur: 100,
        bonusReturned: false,
        giftReturned: false,
      });
    } finally {
      Date.now = realNow;
    }
  });
});

describe("a session drawn from a bonus, cancelled by link", () => {
  beforeEach(() => {
    bookingRow = {
      ...bookingRow,
      payment_mode: "bonus",
      payment_status: "paid",
      amount_paid_eur: 0,
      bonus_id: "bn-1",
      contact_bonuses: { sessions_total: 5 },
    };
  });

  test("in time it goes back to the bonus: the page says so and the history records it", async () => {
    setSystemTime(new Date("2026-07-13T09:00:00Z"));
    const page = await actions.fetchCancellableBooking("tok");
    expect(page).toMatchObject({
      cancellable: true,
      bonusSession: true,
      refundEur: null,
    });
    const res = await actions.cancelBookingByToken("tok", "es");
    expect(res).toEqual({
      ok: true,
      refundEur: null,
      bonusReturned: true,
      giftReturned: false,
    });
    expect(recorded.find((e) => e.event === "bonus_returned")?.summary).toBe(
      "Sesión devuelta al bono de 5 sesiones · cancelada con 48 h de antelación",
    );
    expect(recorded.some((e) => e.event === "refund_owed")).toBe(false);
  });

  test("23 hours before in summer it cannot be cancelled by link, and nothing is written", async () => {
    setSystemTime(new Date("2026-07-14T10:00:00Z"));
    const page = await actions.fetchCancellableBooking("tok");
    expect(page).toMatchObject({ cancellable: false, bonusSession: true });
    expect((await actions.cancelBookingByToken("tok", "es")).ok).toBe(false);
    expect(recorded).toEqual([]);
  });

  test("a booking paid online is no bonus session", async () => {
    bookingRow = { ...bookingRow, payment_mode: "full", bonus_id: null };
    setSystemTime(new Date("2026-07-13T09:00:00Z"));
    expect((await actions.fetchCancellableBooking("tok"))?.bonusSession).toBe(
      false,
    );
    const res = await actions.cancelBookingByToken("tok", "es");
    expect(res.bonusReturned).toBe(false);
  });
});
