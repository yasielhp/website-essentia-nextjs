import { describe, expect, test } from "bun:test";
import { staffRefundOwedEmail } from "./staff-refund-owed";

/**
 * The office's email when a client paid MORE than the booking costs: the
 * excess is what to return, the booking stays, and it must not read like a
 * cancellation.
 */
const base = {
  clientName: "Ana García",
  clientEmail: "ana@example.test",
  service: "Manual Therapies — Drenaje",
  session: "15 de diciembre, 10:00",
  amount: "7,00 €",
  orderId: "790098209516",
  source: "overpaid" as const,
  late: false,
  overpaid: { paid: "70,00 €", price: "63,00 €" },
  bookingUrl: "https://app.example.test/dashboard/bookings/b-1",
};

describe("staffRefundOwedEmail, an overpayment", () => {
  test("in Spanish: the excess, what was charged, the price and the order", () => {
    const html = staffRefundOwedEmail({ ...base, locale: "es" });
    expect(html).toContain("Hay que devolver 7,00 € a Ana García: pagó de más");
    expect(html).toContain("SIGUE pagada y confirmada");
    expect(html).toContain("Cobrado");
    expect(html).toContain("70,00 €");
    expect(html).toContain("Precio de la reserva");
    expect(html).toContain("63,00 €");
    expect(html).toContain("790098209516");
    expect(html).toContain("no se ha cancelado: sigue pagada y confirmada");
    expect(html).not.toContain("Esta reserva se pagó online y se ha cancelado");
  });

  test("does not say why the price changed: a coupon, a discount or an edit", () => {
    const es = staffRefundOwedEmail({ ...base, locale: "es" });
    expect(es).toContain(
      "el precio de la reserva es ahora menor que lo cobrado, por ejemplo porque se aplicó un cupón o un descuento, o porque se cambió el precio",
    );
    expect(es).not.toContain("bajara el precio");
    const en = staffRefundOwedEmail({ ...base, locale: "en" });
    expect(en).toContain(
      "the booking&#39;s price is now lower than what was charged, for example because a coupon or a discount was applied, or because the price was changed",
    );
    expect(en).not.toContain("lowered the price");
  });

  test("in English too", () => {
    const html = staffRefundOwedEmail({ ...base, locale: "en" });
    expect(html).toContain(
      "7,00 € must be returned to Ana García (paid too much)",
    );
    expect(html).toContain("STAYS paid and confirmed");
    expect(html).toContain("Charged");
    expect(html).toContain("Booking price");
    expect(html).not.toContain("has been cancelled. Return the amount");
  });

  test("the other reasons are unchanged: no charged or price rows", () => {
    const html = staffRefundOwedEmail({
      ...base,
      source: "client_link",
      overpaid: null,
    });
    expect(html).not.toContain("Cobrado");
    expect(html).not.toContain("Precio de la reserva");
    expect(html).toContain("Esta reserva se pagó online y se ha cancelado");
  });
});
