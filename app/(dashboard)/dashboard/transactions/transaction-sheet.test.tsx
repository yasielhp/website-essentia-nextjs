import { afterAll, describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import enDashboard from "../../../../messages/en/dashboard.json";
import esDashboard from "../../../../messages/es/dashboard.json";
import { paymentAttempts } from "@/lib/payments/payment-attempts";

// The sheet's read reaches the database: replaced here, put back after
// (`mock.module` is process-wide).
const realEvents = await import("@/actions/booking-events");
mock.module("@/actions/booking-events", () => ({
  fetchBookingEvents: async () => [],
}));
afterAll(() => {
  mock.module("@/actions/booking-events", () => realEvents);
});

const { PaymentsView, TransactionSheet } = await import("./transaction-sheet");
const { TransactionList, buildFormatters } = await import("./transaction-list");

const row = {
  id: "5c7afd5e-73b4-4c80-89fe-0e566fe8c92f",
  type: "booking" as const,
  title: "Terapias manuales",
  subtitle: "60 min",
  client: "Ana Prueba",
  clientEmail: "ana@example.test",
  reservedBy: "anonymous",
  date: "2026-12-22",
  amount: 0,
  listAmount: 90,
  status: "failed",
  created_at: "2026-12-15T09:08:51Z",
  paymentWait: {
    status: "cancelled",
    payment_status: "failed",
    payment_mode: "full",
  },
};

const messagesOf = (locale: "es" | "en") => ({
  dashboard: locale === "es" ? esDashboard : enDashboard,
});

function draw(locale: "es" | "en", node: React.ReactNode) {
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={messagesOf(locale)}
      timeZone="Atlantic/Canary"
    >
      {node}
    </NextIntlClientProvider>,
  );
}

const refused = paymentAttempts(
  [
    {
      id: "1",
      channel: "payment",
      event: "checkout",
      providerId: "797325924185",
      error: null,
      summary: "Pago iniciado · 90,00 € · pedido 797325924185",
      createdAt: "2026-12-15T09:12:04Z",
    },
    {
      id: "2",
      channel: "payment",
      event: "failed",
      providerId: "797325924185",
      error: "Ds_Response 9915",
      summary: "Pago rechazado por Redsys",
      createdAt: "2026-12-15T09:12:37Z",
    },
  ],
  { now: Date.parse("2026-12-15T12:00:00Z"), bookingOpen: false },
);

describe("the transaction sheet", () => {
  for (const locale of ["es", "en"] as const) {
    const t = (locale === "es" ? esDashboard : enDashboard).transactions;
    const fmt = buildFormatters(locale);

    test(`${locale}: a refused payment says why, with the code and the order`, () => {
      const html = draw(
        locale,
        <PaymentsView
          state={{ kind: "ready", attempts: refused }}
          bookingId={row.id}
          fmt={fmt}
          onRetry={() => {}}
        />,
      );
      expect(html).toContain(t.detail.payments.outcome.refused);
      expect(html).toContain(t.redsys.user_cancelled.title);
      expect(html).toContain(t.redsys.user_cancelled.hint);
      expect(html).toContain("9915");
      expect(html).toContain("797325924185");
      expect(html).toContain(`href="/dashboard/bookings/${row.id}"`);
    });

    test(`${locale}: a paid order names each figure, and says when once`, () => {
      const paid = paymentAttempts(
        [
          {
            id: "1",
            channel: "payment",
            event: "checkout",
            providerId: "797512783141",
            error: null,
            summary:
              "Pago iniciado · 63,00 € · pedido 797512783141 · cupón BIENVENIDA10 −7,00 €",
            createdAt: "2026-12-17T13:06:04Z",
          },
          {
            id: "2",
            channel: "payment",
            event: "paid",
            providerId: "797512783141",
            error: null,
            summary: "Pago recibido",
            createdAt: "2026-12-17T13:06:37Z",
          },
        ],
        { now: Date.parse("2026-12-18T12:00:00Z"), bookingOpen: false },
      );
      const html = draw(
        locale,
        <PaymentsView
          state={{ kind: "ready", attempts: paid }}
          bookingId={row.id}
          fmt={fmt}
          onRetry={() => {}}
        />,
      );
      const names = [...html.matchAll(/<dt[^>]*>(.*?)<\/dt>/g)].map(
        (m) => m[1],
      );
      const f = t.detail.payments.fields;
      expect(names).toEqual([f.status, f.order, f.amount, f.coupon, f.paidAt]);
      expect(html).toContain("BIENVENIDA10");
      expect(html).not.toContain("Pago iniciado");
    });

    test(`${locale}: no attempts, a failed read and the wait are said`, () => {
      const none = draw(
        locale,
        <PaymentsView
          state={{ kind: "ready", attempts: [] }}
          bookingId={row.id}
          fmt={fmt}
          onRetry={() => {}}
        />,
      );
      expect(none).toContain(t.detail.payments.none);
      const failed = draw(
        locale,
        <PaymentsView
          state={{ kind: "failed" }}
          bookingId={row.id}
          fmt={fmt}
          onRetry={() => {}}
        />,
      );
      expect(failed).toContain(t.detail.payments.failed);
      expect(failed).toContain(t.detail.payments.retry);
    });

    test(`${locale}: the sheet shows the row's data, and payments only for a booking`, () => {
      const booking = draw(
        locale,
        <TransactionSheet row={row} locale={locale} onClose={() => {}} />,
      );
      expect(booking).toContain('role="dialog"');
      expect(booking).toContain(t.detail.title);
      expect(booking).toContain("Ana Prueba");
      expect(booking).toContain("ana@example.test");
      expect(booking).toContain(t.detail.payments.title);
      expect(booking).toContain(t.detail.payments.loading);

      const bonus = draw(
        locale,
        <TransactionSheet
          row={{
            ...row,
            type: "bonus",
            title: "",
            bonusSessions: 5,
            paymentWait: undefined,
          }}
          locale={locale}
          onClose={() => {}}
        />,
      );
      expect(bonus).not.toContain(t.detail.payments.title);
    });

    test(`${locale}: the client's row opens her record, when there is one`, () => {
      const sheet = (contactId: string | null) =>
        draw(
          locale,
          <TransactionSheet
            row={{ ...row, contactId }}
            locale={locale}
            onClose={() => {}}
          />,
        );
      expect(sheet("c1")).toContain('href="/dashboard/contacts/c1"');
      expect(sheet(null)).not.toContain("/dashboard/contacts/");
    });

    test(`${locale}: how it was paid, and what is owed only when something is`, () => {
      const modes = (locale === "es" ? esDashboard : enDashboard).bookings
        .detail.payment.mode;
      const sheet = (owed: number) =>
        draw(
          locale,
          <TransactionSheet
            row={{ ...row, owed }}
            locale={locale}
            onClose={() => {}}
          />,
        );
      expect(sheet(0)).toContain(modes.full);
      expect(sheet(0)).not.toContain(`>${t.detail.fields.owed}</dt>`);
      expect(sheet(45)).toContain(`>${t.detail.fields.owed}</dt>`);
    });

    test(`${locale}: each row of the list has a button that opens it`, () => {
      const html = draw(
        locale,
        <TransactionList
          rows={[row]}
          loading={false}
          locale={locale}
          onOpen={() => {}}
        />,
      );
      const label = t.detail.openRow
        .replace("{title}", row.title)
        .replace("{client}", row.client);
      // Once on the phone's card, once on the desk's row.
      expect(html.split(`aria-label="${label}"`).length - 1).toBe(2);
    });
  }
});
