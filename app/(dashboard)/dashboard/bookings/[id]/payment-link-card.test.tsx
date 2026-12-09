import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../../messages/es/dashboard.json";
import en from "../../../../../messages/en/dashboard.json";
import { PaymentLinkCard } from "./payment-link-card";
import {
  payLinkCardView,
  type PayLinkCardView,
  type PayLinkStateRead,
} from "./payment-link-view";

/**
 * The booking page's «Enlace de pago» card, in both languages, for a booking
 * that can have a link made, one whose hour is held, one whose link expired,
 * and the cases where the page draws no card at all.
 */

const NOW = new Date("2027-07-14T12:00:00.000Z");
// 10:00 UTC in July is 11:00 in Tenerife.
const HELD = "2027-07-15T10:00:00.000Z";
const EXPIRED = "2027-07-14T08:30:00.000Z";

const read = (over: Partial<PayLinkStateRead> = {}): PayLinkStateRead => ({
  ok: true,
  canIssue: true,
  problem: null,
  heldUntil: null,
  ...over,
});

/** What the page does: the view first, the card only when it is shown. */
function page(
  locale: "es" | "en",
  state: PayLinkStateRead | null,
  status: string | null = "pending",
): string {
  const view: PayLinkCardView = payLinkCardView({ status, state, now: NOW });
  if (!view.show) return "";
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ dashboard: locale === "es" ? es : en }}
    >
      <PaymentLinkCard
        bookingId="3b7c1f6e-0d9a-4b52-8c1e-5a2f9d4e7b10"
        view={view}
        locale={locale}
        onIssued={() => {}}
      />
    </NextIntlClientProvider>,
  );
}

describe("a booking with no link yet, that can have one", () => {
  test("Spanish: says why and offers the first link", () => {
    const out = page("es", read());
    expect(out).toContain("Enlace de pago");
    expect(out).toContain("Esta reserva está pendiente de pago");
    expect(out).toContain("Generar enlace (24 h)");
    expect(out).not.toContain("Generar enlace nuevo");
    expect(out).not.toContain("reservada hasta");
    // No link on screen until one is made.
    expect(out).not.toContain("Copiar enlace");
  });

  test("English", () => {
    const out = page("en", read());
    expect(out).toContain("Payment link");
    expect(out).toContain("This booking is pending payment");
    expect(out).toContain("Generate link (24 h)");
  });
});

describe("a booking whose hour is held by a link", () => {
  test("Spanish: until when, in Tenerife time, and a new link can be made", () => {
    const out = page("es", read({ heldUntil: HELD }));
    expect(out).toContain(
      "La hora está reservada hasta el 15 jul 2027 a las 11:00.",
    );
    expect(out).toContain("Generar enlace nuevo (24 h)");
    expect(out).not.toContain("caducó");
  });

  test("English", () => {
    const out = page("en", read({ heldUntil: HELD }));
    expect(out).toContain("The hour is held until 15 Jul 2027 at 11:00.");
    expect(out).toContain("Generate new link (24 h)");
  });

  test("a link that works but no new one can be made: the reason, no button", () => {
    const out = page(
      "es",
      read({ canIssue: false, problem: "past", heldUntil: HELD }),
    );
    expect(out).toContain("La hora está reservada hasta");
    expect(out).toContain("La sesión ya ha empezado o no tiene día y hora.");
    expect(out).not.toContain("Generar enlace");
  });
});

describe("a booking whose link expired and still waits", () => {
  test("Spanish: it says so and offers a new link", () => {
    const out = page("es", read({ heldUntil: EXPIRED }));
    expect(out).toContain("El enlace caducó el 14 jul 2027 a las 09:30.");
    expect(out).toContain("La hora puede liberarse en cualquier momento.");
    expect(out).toContain("Generar enlace nuevo (24 h)");
    expect(out).not.toContain("La hora está reservada hasta");
  });

  test("English", () => {
    const out = page("en", read({ heldUntil: EXPIRED }));
    expect(out).toContain("The link expired on 14 Jul 2027 at 09:30.");
    expect(out).toContain("Generate new link (24 h)");
  });
});

describe("nothing to show draws no card", () => {
  test("no link and no way to make one", () => {
    expect(page("es", read({ canIssue: false, problem: "not_centre" }))).toBe(
      "",
    );
  });

  test("the state could not be read", () => {
    expect(page("es", null)).toBe("");
  });

  test("a booking that was paid or cancelled, though its history holds a link", () => {
    for (const status of ["confirmed", "cancelled"]) {
      expect(
        page(
          "es",
          read({ canIssue: false, problem: "not_open", heldUntil: HELD }),
          status,
        ),
      ).toBe("");
    }
  });
});

describe("making a link", () => {
  const source = readFileSync(
    join(import.meta.dir, "payment-link-card.tsx"),
    "utf8",
  );

  test("a second click cannot make a second link, and the button waits", () => {
    expect(source).toContain("if (busyRef.current) return;");
    expect(source).toContain("disabled={busy}");
  });

  test("the link made is kept under its booking, so a re-read does not lose it", () => {
    expect(source).toContain("issued?.bookingId === bookingId");
    // The page is told only after the link is in the card's own state.
    expect(source.indexOf("setIssued(")).toBeLessThan(
      source.indexOf("onIssued()"),
    );
  });

  test("an error is shown as a translated sentence, never the raw key", () => {
    expect(source).toContain("tErrors(error)");
    expect(source).toContain("tErrors(payLinkErrorKey(view.problem))");
  });
});
