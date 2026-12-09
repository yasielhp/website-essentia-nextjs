import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../../messages/es/dashboard.json";
import en from "../../../../../messages/en/dashboard.json";
import type { PayLinkOutcome } from "../_shared/payment-link-reply";
import { PayLinkResult } from "./pay-link-result";

/**
 * What the desk sees after making a booking charged by payment link: the link
 * when there is one, and when there is not, that the booking stands and where
 * to make the link again. Both languages.
 */

const BOOKING = "3b7c1f6e-0d9a-4b52-8c1e-5a2f9d4e7b10";
const URL = "https://example.test/es/pagar/abc~def";

const issued: PayLinkOutcome = {
  kind: "issued",
  link: {
    ok: true,
    bookingId: BOOKING,
    url: URL,
    locale: "es",
    expiresAt: "2027-07-15T10:00:00.000Z",
  },
};

function render(locale: "es" | "en", outcome: PayLinkOutcome): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ dashboard: locale === "es" ? es : en }}
    >
      <PayLinkResult bookingId={BOOKING} outcome={outcome} locale={locale} />
    </NextIntlClientProvider>,
  );
}

describe("a booking made with a payment link: the link was made", () => {
  test("Spanish", () => {
    const out = render("es", issued);
    expect(out).toContain("Reserva creada, pendiente de pago");
    expect(out).toContain(`value="${URL}"`);
    expect(out).toContain("Copiar enlace");
    expect(out).toContain("Válido hasta el 15 jul 2027 a las 11:00");
    expect(out).toContain(`href="/dashboard/bookings/${BOOKING}"`);
    expect(out).toContain("Ir a la reserva");
    // Not the failure's words.
    expect(out).not.toContain("no se ha podido generar");
  });

  test("English", () => {
    const out = render("en", issued);
    expect(out).toContain("Booking created, pending payment");
    expect(out).toContain("Copy link");
    expect(out).toContain("Valid until 15 Jul 2027 at 11:00");
    expect(out).toContain("Go to the booking");
    expect(out).toContain(`href="/dashboard/bookings/${BOOKING}"`);
  });
});

describe("a booking made with a payment link: the link could not be made", () => {
  const failed: PayLinkOutcome = { kind: "error", error: "failed" };

  test("Spanish: the booking was created, why, and the way to the booking", () => {
    const out = render("es", failed);
    expect(out).toContain("Reserva creada");
    expect(out).not.toContain("pendiente de pago</h1>");
    expect(out).toContain(
      "La reserva se ha creado, pero no se ha podido generar el enlace de pago",
    );
    expect(out).toContain("Puedes generarlo desde la página de la reserva");
    expect(out).toContain("Motivo: No se pudo generar el enlace.");
    expect(out).toContain('role="alert"');
    expect(out).toContain(`href="/dashboard/bookings/${BOOKING}"`);
    // No link to copy.
    expect(out).not.toContain("Copiar enlace");
  });

  test("English", () => {
    const out = render("en", failed);
    expect(out).toContain("The booking was created, but the payment link");
    expect(out).toContain("generate it from the booking&#x27;s page");
    expect(out).toContain("Reason: The link could not be made. Try again.");
    expect(out).toContain("Go to the booking");
  });

  test("every reason is a translated sentence, never the raw key", () => {
    for (const error of [
      "invalid",
      "not_found",
      "forbidden",
      "failed",
      "session",
      "not_open",
      "already_paid",
      "not_desk",
      "not_centre",
      "no_tier",
      "past",
    ] as const) {
      for (const locale of ["es", "en"] as const) {
        const out = render(locale, { kind: "error", error });
        expect(out).not.toContain(`: ${error}<`);
        expect(out).not.toContain("dashboard.bookings.payLink");
        expect(out).toContain(locale === "es" ? "Motivo: " : "Reason: ");
      }
    }
  });
});
