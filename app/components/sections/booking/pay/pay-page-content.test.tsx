import { afterAll, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import enBooking from "../../../../../messages/en/booking.json";
import esBooking from "../../../../../messages/es/booking.json";
import { formatBookingDate, formatPrice } from "@/utils/format";
import type { PayPageData, PayPageReady } from "@/lib/bookings/pay-page";

// The component is drawn without a mounted app: the router's hooks are
// replaced and the real module put back afterwards (`mock.module` is
// process-wide).
const realNavigation = await import("next/navigation");
mock.module("next/navigation", () => ({
  ...realNavigation,
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));
afterAll(() => {
  mock.module("next/navigation", () => realNavigation);
});

const { PayPageContent } = await import("./pay-page-content");

/**
 * The payment page of a payment link as markup, in both languages and in each
 * of its states. A translation key that is missing throws, so every word drawn
 * here exists in both languages. What the buttons DO is in `pay-request.test.ts`
 * (the request) and what the page decides is in `app/lib/bookings/pay-page.test.ts`.
 */

type Locale = "es" | "en";
const MESSAGES = {
  es: { booking: esBooking },
  en: { booking: enBooking },
};

const render = (data: PayPageData, locale: Locale = "es"): string =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={MESSAGES[locale]}
      onError={(error) => {
        throw error;
      }}
    >
      <PayPageContent data={data} />
    </NextIntlClientProvider>,
  );

const READY: PayPageReady = {
  state: "ready",
  token: "payload~signature",
  bookingId: "11111111-1111-4111-8111-111111111111",
  treatment: "Terapias manuales",
  sessionType: "Espira",
  minutes: 60,
  dateIso: "2026-12-12",
  time: "10:00",
  listCents: 6550,
  onlineDiscountPercent: 10,
  totalCents: 5895,
  firstName: "Clara",
  locale: "es",
  expiresAt: "2026-12-10T12:00:00.000Z",
  checkout: {
    email: "clienta@example.test",
    name: "Clara Prueba",
    phone: "+34 600 11 22 33",
    description: "Terapias manuales",
    date: "2026-12-12",
    time: "10:00",
  },
};

const money = (cents: number, locale: Locale) =>
  formatPrice(cents / 100, locale);

describe("a booking she can pay", () => {
  test("greets her by name and shows the booking in Spanish", () => {
    const html = render(READY);
    expect(html).toContain("Hola, Clara.");
    expect(html).toContain("Terapias manuales");
    expect(html).toContain("Espira · 60 min");
    expect(html).toContain(formatBookingDate("2026-12-12", "es"));
    expect(html).toContain(">10:00<");
    // The link's deadline, in the Canary clock, in her language.
    expect(html).toContain("Puedes pagar hasta el");
    expect(html).toContain("(hora de Canarias)");
  });

  test("shows the booking in English too", () => {
    const html = render({ ...READY, treatment: "Manual Therapies" }, "en");
    expect(html).toContain("Hello, Clara.");
    expect(html).toContain("Manual Therapies");
    expect(html).toContain("Espira · 60 min");
    expect(html).toContain(formatBookingDate("2026-12-12", "en"));
    expect(html).toContain("You can pay until");
    expect(html).toContain("(Canary Islands time)");
  });

  test("draws the price lines from the cents it was handed, in each language", () => {
    for (const locale of ["es", "en"] as const) {
      const html = render(READY, locale);
      expect(html).toContain(money(6550, locale));
      expect(html).toContain(`−${money(655, locale)}`);
      expect(html).toContain(money(5895, locale));
      // The percentage is the booking form's own wording (its spacing too).
      expect(html).toContain(
        MESSAGES[locale].booking.confirmStep.discountPercent.replace(
          "{percent}",
          "10",
        ),
      );
      // The button says what she pays, the very figure of the total line.
      expect(html).toContain(
        locale === "es"
          ? `Pagar ${money(5895, locale)}`
          : `Pay ${money(5895, locale)}`,
      );
    }
  });

  test("with no online discount there is no discount line", () => {
    const html = render({
      ...READY,
      listCents: 7000,
      totalCents: 7000,
      onlineDiscountPercent: 0,
    });
    expect(html).toContain(money(7000, "es"));
    expect(html).not.toContain("Descuento");
    expect(html).not.toContain("−");
    // The list line and the total line both say it.
    expect(html.split(money(7000, "es")).length - 1).toBeGreaterThanOrEqual(3);
  });

  test("prices with cents are shown with their cents", () => {
    const html = render({
      ...READY,
      listCents: 1999,
      totalCents: 1699,
      onlineDiscountPercent: 15,
    });
    expect(html).toContain(money(1999, "es"));
    expect(html).toContain(money(1699, "es"));
    expect(html).toContain(`−${money(300, "es")}`);
  });

  test("the terms box starts unticked and the pay button starts disabled", () => {
    for (const locale of ["es", "en"] as const) {
      const html = render(READY, locale);
      const box = /<input[^>]*type="checkbox"[^>]*>/.exec(html)?.[0] ?? "";
      expect(box).not.toBe("");
      expect(box).not.toContain("checked");
      expect(box).toContain('aria-required="true"');
      const button = /<button[^>]*>/.exec(html)?.[0] ?? "";
      expect(button).toContain('type="button"');
      expect(button).toContain("disabled");
    }
  });

  test("the box links the Terms and the Privacy Policy in a new tab, in her language", () => {
    const es = render(READY, "es");
    expect(es).toContain("Acepto los");
    expect(es).toMatch(
      /<a href="\/es\/terms" target="_blank" rel="noopener noreferrer"[^>]*>Términos<\/a>/,
    );
    expect(es).toMatch(
      /<a href="\/es\/privacy" target="_blank" rel="noopener noreferrer"[^>]*>Política de Privacidad<\/a>/,
    );
    const en = render(READY, "en");
    expect(en).toContain("I accept the");
    expect(en).toMatch(
      /<a href="\/terms" target="_blank" rel="noopener noreferrer"[^>]*>Terms<\/a>/,
    );
    expect(en).toMatch(
      /<a href="\/privacy" target="_blank" rel="noopener noreferrer"[^>]*>Privacy Policy<\/a>/,
    );
  });

  test("says the 24-hour rule before she pays", () => {
    expect(render(READY, "es")).toContain(
      "Puedes cambiarla o cancelarla hasta 24 horas antes de la sesión",
    );
    expect(render(READY, "en")).toContain(
      "You can change or cancel it up to 24 hours before the session",
    );
  });

  test("offers WhatsApp for a question, with a message that names nobody", () => {
    const html = render(READY, "es");
    const href = /href="(https:\/\/wa\.me\/[^"]+)"/.exec(html)?.[1] ?? "";
    expect(href).toStartWith("https://wa.me/34711510031?text=");
    const text = decodeURIComponent(href.split("?text=")[1]!);
    expect(text).toBe(
      "Hola, tengo una duda sobre el pago de mi reserva en Essentia.",
    );
    expect(href).not.toContain("payload");
    expect(html).toContain('rel="noopener noreferrer"');
  });

  test("without a first name it still greets her", () => {
    expect(render({ ...READY, firstName: "" })).toContain(">Hola.<");
    expect(render({ ...READY, firstName: "" }, "en")).toContain(">Hello.<");
  });

  test("a session type with no label or length draws only what there is", () => {
    const noLabel = render({ ...READY, sessionType: null });
    expect(noLabel).toContain("60 min");
    expect(noLabel).not.toContain("Espira");
    const none = render({ ...READY, sessionType: null, minutes: null });
    expect(none).not.toContain(">Sesión<");
  });

  test("what the client's record says is text, never markup", () => {
    const html = render({
      ...READY,
      firstName: '<img src=x onerror="alert(1)">',
      treatment: "<script>alert(1)</script>",
      sessionType: "<b>x</b>",
    });
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<b>x</b>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;img src=x onerror=");
  });

  test("never prints her address, her phone or the token", () => {
    for (const locale of ["es", "en"] as const) {
      const html = render(READY, locale);
      for (const secret of [
        "clienta@example.test",
        "+34 600 11 22 33",
        "Prueba",
        "payload~signature",
      ]) {
        expect(html).not.toContain(secret);
      }
    }
  });
});

describe("the pages that are not a payment", () => {
  const CASES = {
    invalid: {
      es: ["Este enlace ya no es válido", "Pedir un enlace nuevo"],
      en: ["This link is no longer valid", "Ask for a new link"],
    },
    paid: {
      es: ["Esta reserva ya está pagada", "Escribirnos por WhatsApp"],
      en: ["This booking is already paid", "Write to us on WhatsApp"],
    },
    closed: {
      es: ["Esta reserva ya no está disponible", "Escribirnos por WhatsApp"],
      en: ["This booking is no longer available", "Write to us on WhatsApp"],
    },
    unavailable: {
      es: ["No hemos podido cargar tu reserva", "Recargar la página"],
      en: ["We could not load your booking", "Reload the page"],
    },
  } as const;

  for (const state of Object.keys(CASES) as (keyof typeof CASES)[]) {
    for (const locale of ["es", "en"] as const) {
      test(`${state} in ${locale}: says it and offers WhatsApp, with no payment`, () => {
        const html = render({ state }, locale);
        const [heading, cta] = CASES[state][locale];
        expect(html).toContain(heading);
        expect(html).toContain(cta);
        expect(html).toContain("https://wa.me/34711510031?text=");
        // No pay button, no terms box, no price.
        expect(html).not.toContain('type="checkbox"');
        expect(html).not.toContain(money(5895, locale));
        expect(html).not.toContain("data-pay-price");
      });
    }
  }

  test("the invalid page asks for a new link in a message that carries no token", () => {
    const html = render({ state: "invalid" }, "es");
    const href = /href="(https:\/\/wa\.me\/[^"]+)"/.exec(html)?.[1] ?? "";
    expect(decodeURIComponent(href.split("?text=")[1]!)).toBe(
      "Hola, el enlace de pago de mi reserva en Essentia ya no es válido. ¿Me podéis enviar uno nuevo?",
    );
  });

  test("the WhatsApp buttons open a new tab and say so to a screen reader", () => {
    for (const locale of ["es", "en"] as const) {
      const html = render({ state: "closed" }, locale);
      expect(html).toContain('target="_blank"');
      expect(html).toContain('rel="noopener noreferrer"');
      expect(html).toContain(
        locale === "es"
          ? "(se abre WhatsApp en una pestaña nueva)"
          : "(opens WhatsApp in a new tab)",
      );
    }
  });
});

describe("the source", () => {
  const read = (path: string) =>
    readFileSync(join(import.meta.dir, path), "utf8");
  const FILES = [
    "pay-page-content.tsx",
    "pay-request.ts",
    "../../../../lib/bookings/pay-page.ts",
    "../../../../(site)/[locale]/(page)/booking/pay/[token]/page.tsx",
  ];

  test("no price is typed in the page or its copy: every figure comes from data", () => {
    for (const file of FILES) {
      const source = read(file);
      expect({ file, euro: /€/.test(source) }).toEqual({ file, euro: false });
      // Nor a price written as digits with a currency word.
      expect({ file, eur: /\d\s?(eur|euros?)\b/i.test(source) }).toEqual({
        file,
        eur: false,
      });
    }
    for (const messages of [esBooking.payLink, enBooking.payLink]) {
      const text = JSON.stringify(messages);
      expect(text).not.toContain("€");
      expect(text).not.toMatch(/\d\s?(eur|euros?)\b/i);
      // Money is always a placeholder the page fills.
      expect(text).toContain("{total}");
    }
  });

  test("nothing the client's record holds is rendered as HTML", () => {
    expect(read("pay-page-content.tsx")).not.toContain(
      "dangerouslySetInnerHTML",
    );
  });

  test("the copy is complete in both languages and has the same shape", () => {
    const shape = (value: unknown, path = ""): string[] =>
      typeof value === "object" && value !== null
        ? Object.entries(value).flatMap(([key, child]) =>
            shape(child, `${path}.${key}`),
          )
        : [path];
    expect(shape(esBooking.payLink)).toEqual(shape(enBooking.payLink));
    const placeholders = (text: string) =>
      [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    const walk = (a: unknown, b: unknown): void => {
      if (typeof a === "string" && typeof b === "string") {
        expect(placeholders(a)).toEqual(placeholders(b));
      } else if (typeof a === "object" && a && typeof b === "object" && b) {
        for (const key of Object.keys(a)) {
          walk(
            (a as Record<string, unknown>)[key],
            (b as Record<string, unknown>)[key],
          );
        }
      }
    };
    walk(esBooking.payLink, enBooking.payLink);
  });
});
