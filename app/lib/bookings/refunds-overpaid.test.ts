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
import { overpaidOwed, refundState, onlinePayment } from "./refund-rules";
import type { PaymentEntry, RefundBooking } from "./refund-rules";

/**
 * The real `recordOverpaidPayment` and `withdrawRefundOnReactivation`, with
 * the database, the mailer and the history replaced: what an excess writes,
 * that the same order is never owed twice, and that bringing a cancelled
 * booking back leaves the excess owed.
 */

const O1 = "790098209516";
const O3 = "790098255555";

let bookingRow: Record<string, unknown> | null = null;
let entries: Record<string, unknown>[] = [];
let sent: { to: string; subject: string; html: string }[] = [];
let recorded: {
  event?: string;
  channel?: string;
  summary?: string;
  providerId?: string | null;
  payload?: Record<string, unknown> | null;
}[] = [];

function chain(table: string): unknown {
  const result = () => {
    if (table === "bookings") return { data: bookingRow, error: null };
    if (table === "booking_events") return { data: entries, error: null };
    if (table === "profiles") {
      return { data: { email: "office@example.test" }, error: null };
    }
    return { data: null, error: null };
  };
  const proxy: unknown = new Proxy(() => {}, {
    get(_t, prop) {
      if (prop === "then") {
        return (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) =>
          Promise.resolve(result()).then(ok, bad);
      }
      return () => proxy;
    },
    apply: () => proxy,
  });
  return proxy;
}

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  send: { ...(await import("@/emails/send")) },
  record: { ...(await import("@/lib/booking-events/record")) },
};
let recordOverpaidPayment: typeof import("./refunds").recordOverpaidPayment;
let withdrawRefundOnReactivation: typeof import("./refunds").withdrawRefundOnReactivation;

beforeAll(async () => {
  process.env.NEXT_PUBLIC_APP_URL ??= "https://app.example.test";
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => ({ database: { from: (t: string) => chain(t) } }),
  }));
  mock.module("@/emails/send", () => ({
    ...real.send,
    sendEmail: async (m: (typeof sent)[number]) => {
      sent.push(m);
      return { error: null, id: "re-1" };
    },
  }));
  mock.module("@/lib/booking-events/record", () => ({
    ...real.record,
    recordBookingEvent: async (e: (typeof recorded)[number]) => {
      recorded.push(e);
      // The history is what was written: the next read finds it.
      entries.push({
        event: e.event,
        actor_role: "system",
        provider_id: e.providerId ?? null,
        payload: e.payload ?? null,
        created_at: new Date(
          Date.UTC(2026, 10, 28, 0, entries.length),
        ).toISOString(),
      });
    },
  }));
  ({ recordOverpaidPayment, withdrawRefundOnReactivation } =
    await import("./refunds"));
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/emails/send", () => real.send);
  mock.module("@/lib/booking-events/record", () => real.record);
});

beforeEach(() => {
  bookingRow = {
    id: "b-1",
    status: "confirmed",
    payment_status: "paid",
    payment_mode: "full",
    amount_paid_eur: "70.00",
    stripe_session_id: O1,
    balance_settled_method: null,
    first_name: "Ana",
    last_name: "García",
    email: "ana@example.test",
    service_title: "Manual Therapies",
    date: "2026-12-15",
    time: "10:00",
    service_tiers: { label: "Drenaje" },
  };
  entries = [
    {
      event: "paid",
      actor_role: "system",
      provider_id: O1,
      payload: { amountEur: 70 },
      created_at: "2026-11-28T10:00:00Z",
    },
  ];
  sent = [];
  recorded = [];
});

const record = (orderId: string | null = O1, overpaidEur = 7) =>
  recordOverpaidPayment({
    bookingId: "b-1",
    orderId,
    paidEur: 70,
    priceEur: 70 - overpaidEur,
    overpaidEur,
  });
const debts = () =>
  recorded.filter(
    (e) => e.event === "refund_owed" && e.payload?.reason === "overpaid",
  );

describe("recordOverpaidPayment", () => {
  test("writes the words, the debt for the excess alone, and tells the office", async () => {
    await record();

    expect(recorded.map((e) => e.event)).toEqual([
      "overpaid",
      "refund_owed",
      "refund_owed", // the office's email, recorded in the history
    ]);
    expect(recorded[0]!.summary).toBe(
      `Pago de ${formatPrice(70, "es")} sobre un precio de ${formatPrice(63, "es")}: sobran ${formatPrice(7, "es")} · pedido ${O1} · la reserva sigue pagada y confirmada; solo se debe devolver lo que sobra`,
    );
    expect(debts()).toHaveLength(1);
    expect(debts()[0]).toMatchObject({
      providerId: O1,
      payload: { amountEur: 7, orderId: O1, paidEur: 70, priceEur: 63 },
    });
    expect(debts()[0]!.payload).not.toHaveProperty("duplicate");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("office@example.test");
  });

  test("one debt per Redsys order, ever: a second call for the same order does nothing", async () => {
    await record();
    const written = recorded.length;
    const mails = sent.length;

    await record();
    await record();

    expect(recorded).toHaveLength(written);
    expect(sent).toHaveLength(mails);
    expect(debts()).toHaveLength(1);
  });

  test("two different orders each owe their own excess", async () => {
    await record(O1, 7);
    await record(O3, 2.5);
    expect(debts()).toHaveLength(2);
    expect(overpaidOwed(entries as PaymentEntry[])).toEqual({
      owedCents: 950,
      orderId: O3,
    });
    expect(sent).toHaveLength(2);
  });

  test("an order that is not known is still recorded and told", async () => {
    await record(null);
    expect(debts()).toHaveLength(1);
    expect(debts()[0]!.providerId).toBeNull();
    expect(sent[0]!.html).toContain("sin número");
  });

  test("a booking that cannot be read still has its debt written, and never throws", async () => {
    bookingRow = null;
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    await expect(record()).resolves.toBeUndefined();
    quiet.mockRestore();
    expect(debts()).toHaveLength(1);
    expect(sent).toEqual([]);
  });
});

describe("bringing a cancelled booking back", () => {
  const reactivate = () =>
    withdrawRefundOnReactivation({
      bookingId: "b-1",
      actorId: "u-1",
      actorRole: "admin",
    });
  const owedWhole = {
    event: "refund_owed",
    actor_role: "client",
    provider_id: O1,
    payload: { amountEur: 70, reason: "in_advance" },
    created_at: "2026-11-28T11:00:00Z",
  };
  const excess = {
    event: "refund_owed",
    actor_role: "system",
    provider_id: O1,
    payload: { amountEur: 7, orderId: O1, reason: "overpaid" },
    created_at: "2026-11-28T10:30:00Z",
  };

  test("waives what the cancellation owed, and leaves the excess owed", async () => {
    bookingRow = { ...bookingRow!, status: "cancelled" };
    entries.push(excess, owedWhole);
    await reactivate();

    const waived = recorded.filter((e) => e.event === "refund_waived");
    expect(waived).toHaveLength(1);
    expect(waived[0]!.payload).toMatchObject({ amountEur: 70 });

    const booking = { ...bookingRow, status: "confirmed" } as RefundBooking;
    const history = entries as PaymentEntry[];
    expect(
      refundState(booking, history, onlinePayment(booking, history)),
    ).toEqual({ kind: "owed", amountEur: 7, overpaid: true });
  });

  test("with only the excess owed there is nothing of the cancellation to waive", async () => {
    bookingRow = { ...bookingRow!, status: "cancelled" };
    entries.push(excess);
    await reactivate();
    expect(recorded).toEqual([]);
  });
});
