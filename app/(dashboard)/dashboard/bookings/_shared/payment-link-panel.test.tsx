import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../../messages/es/dashboard.json";
import en from "../../../../../messages/en/dashboard.json";
import { PaymentLinkPanel } from "./payment-link-panel";

/**
 * The panel that shows a payment link to copy, in both languages: the address
 * in a read-only field, the button, the deadline on the centre's clock and
 * what to do with it.
 */

const URL = "https://example.test/es/pagar/abc~def";
// 10:00 UTC in July is 11:00 in Tenerife.
const EXPIRES = "2027-07-15T10:00:00.000Z";

function render(
  locale: "es" | "en",
  props: Partial<Parameters<typeof PaymentLinkPanel>[0]> = {},
): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ dashboard: locale === "es" ? es : en }}
    >
      <PaymentLinkPanel
        url={URL}
        expiresAt={EXPIRES}
        linkLocale="es"
        locale={locale}
        {...props}
      />
    </NextIntlClientProvider>,
  );
}

describe("the payment link panel", () => {
  test("Spanish: the address in a read-only field, the button, the deadline in Tenerife time", () => {
    const out = render("es");
    expect(out).toMatch(/<input[^>]*readOnly=""|<input[^>]*readonly=""/i);
    expect(out).toContain(`value="${URL}"`);
    expect(out).toContain("Copiar enlace");
    expect(out).toContain("Enlace de pago");
    expect(out).toContain("Válido hasta el 15 jul 2027 a las 11:00");
    expect(out).toContain(
      "Envíaselo a la clienta por WhatsApp desde la bandeja o pégalo en un mensaje",
    );
    expect(out).toContain("La clienta lo verá en español.");
    // A live region says «copiado» or the failure; both are empty to start.
    expect(out).toContain('aria-live="polite"');
    expect(out).not.toContain("Enlace copiado");
    expect(out).not.toContain("No se pudo copiar");
  });

  test("English, with the link in the client's other language", () => {
    const out = render("en", { linkLocale: "en" });
    expect(out).toContain("Copy link");
    expect(out).toContain("Payment link");
    expect(out).toContain("Valid until 15 Jul 2027 at 11:00");
    expect(out).toContain("from the inbox");
    expect(out).toContain("The client will see it in English.");
  });

  test("a deadline that cannot be read prints no deadline", () => {
    const out = render("es", { expiresAt: "nope" });
    expect(out).not.toContain("Válido hasta");
    expect(out).toContain("Copiar enlace");
  });

  test("the address is never put in an attribute that could run", () => {
    const out = render("es", {
      url: 'https://x.test/"><script>alert(1)</script>',
    });
    expect(out).not.toContain("<script>");
  });
});

describe("the copy button is honest", () => {
  const source = readFileSync(
    join(import.meta.dir, "payment-link-panel.tsx"),
    "utf8",
  );

  test("it says copied only after the copy reported success, and clears its timer", () => {
    // `copyText` answers whether something really copied.
    expect(source).toContain("const copied = await copyText(url)");
    expect(source.indexOf('setCopy("copied")')).toBeGreaterThan(
      source.indexOf("if (copied)"),
    );
    expect(source).toContain("clearTimeout(timer.current)");
    // When it fails, the field is selected so it can be copied by hand.
    expect(source).toContain("inputRef.current?.select()");
  });
});
