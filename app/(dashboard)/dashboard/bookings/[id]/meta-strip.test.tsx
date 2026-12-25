import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../../messages/es/dashboard.json";
import { MetaStrip } from "./booking-detail-sections";
import type { BookingDetail } from "./types";

const ID = "5c7afd5e-73b4-4c80-89fe-0e566fe8c92f";

const booking = (extra: Partial<BookingDetail> = {}) =>
  ({
    id: ID,
    status: "confirmed",
    payment_status: "paid",
    payment_mode: "full",
    price_eur: 63,
    amount_paid_eur: 63,
    location: "center",
    created_at: "2026-12-17T10:00:00Z",
    created_by_role: "anonymous",
    ...extra,
  }) as BookingDetail;

const render = (admin: boolean, extra: Partial<BookingDetail> = {}) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale="es"
      messages={{ dashboard: es }}
      timeZone="Atlantic/Canary"
    >
      <MetaStrip
        booking={booking(extra)}
        locale="es"
        bonuses={[]}
        linkToTransaction={admin}
        onPaymentRecorded={() => {}}
      />
    </NextIntlClientProvider>,
  );

const words = es.bookings.detail.payment;

describe("the payment of a booking, in its strip", () => {
  test("an administrator reads one word, and it opens the transaction", () => {
    const html = render(true);
    expect(html).toContain(`href="/dashboard/transactions?booking=${ID}"`);
    expect(html).toContain(es.bookings.paymentStatus.paid);
    expect(html).not.toContain(words.mode.full);
    expect(html).not.toContain(words.owed);
  });

  test("whoever cannot open that screen has the figures, and no link", () => {
    const html = render(false);
    expect(html).not.toContain("/dashboard/transactions");
    expect(html).toContain(words.mode.full);
    expect(html).toContain(words.owed);
  });

  test("a session on a bonus has nothing to press here: its card is below", () => {
    const html = render(true, { payment_mode: "bonus", bonus_id: "b" });
    expect(html).not.toContain("<button");
  });

  test("what is owed can still be collected from here", () => {
    const owing = {
      payment_status: "deposit_paid",
      payment_mode: "deposit",
      amount_paid_eur: 30,
    } as Partial<BookingDetail>;
    expect(render(true, owing)).toContain(words.settle);
    expect(render(true)).not.toContain(words.settle);
  });
});
