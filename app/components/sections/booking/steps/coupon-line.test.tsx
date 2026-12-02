import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import en from "../../../../../messages/en/booking.json";
import es from "../../../../../messages/es/booking.json";
import { COUPON_NOTICE_KEYS } from "@/lib/coupons/step-outcome";
import type { CouponView } from "@/lib/coupons/step-state";
import { CouponField, CouponLine } from "./coupon-line";

const render = (node: React.ReactNode, locale: "es" | "en" = "es") =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ booking: locale === "es" ? es : en }}
    >
      {node}
    </NextIntlClientProvider>,
  );

const VIEW: CouponView = {
  line: "prompt",
  code: null,
  busy: false,
  codeToSend: null,
  beaten: false,
  chargeCents: null,
  frozen: false,
  preview: null,
  notice: null,
  nothingCharged: false,
  rejected: null,
};

const noop = () => {};
const line = (
  view: Partial<CouponView>,
  amountText: string | null = null,
  locale: "es" | "en" = "es",
) =>
  render(
    <CouponLine
      view={{ ...VIEW, ...view }}
      amountText={amountText}
      onApply={noop}
      onRemove={noop}
      onDismiss={noop}
    />,
    locale,
  );

describe("no coupon: the prompt", () => {
  test("«¿Tienes un cupón?» is a button, and no field is open until she presses it", () => {
    const html = line({});
    expect(html).toMatch(
      /<button[^>]*type="button"[^>]*>¿Tienes un cupón\?<\/button>/,
    );
    expect(html).not.toContain("<input");
    expect(html).not.toContain("<form");
  });

  test("the result line is in the page from the start, polite, so what is said later is announced", () => {
    expect(line({})).toContain('aria-live="polite"');
  });

  test("in English", () => {
    expect(line({}, null, "en")).toContain("Have a coupon?");
  });
});

describe("a coupon in force: «Cupón BIENVENIDA10 · −7,00 € · Quitar»", () => {
  const html = line(
    { line: "applied", code: "BIENVENIDA10", codeToSend: "BIENVENIDA10" },
    "7,00 €",
  );

  test("it names the coupon and the amount, with its minus sign", () => {
    expect(html).toContain("Cupón BIENVENIDA10");
    expect(html).toContain("−7,00 €");
  });

  test("Quitar is a button named after the coupon it removes", () => {
    expect(html).toMatch(
      /<button[^>]*type="button"[^>]*aria-label="Quitar el cupón BIENVENIDA10"[^>]*>Quitar<\/button>/,
    );
  });

  test("the result is announced, once, without being repeated on screen", () => {
    expect(html).toMatch(
      /<p aria-live="polite" class="sr-only">Cupón BIENVENIDA10 aplicado: descuento de 7,00 €\.<\/p>/,
    );
  });

  test("no prompt and no field are drawn over it", () => {
    expect(html).not.toContain("¿Tienes un cupón?");
    expect(html).not.toContain("<input");
  });

  test("in English", () => {
    const en = line(
      { line: "applied", code: "BIENVENIDA10", codeToSend: "BIENVENIDA10" },
      "€7.00",
      "en",
    );
    expect(en).toContain("Coupon BIENVENIDA10");
    expect(en).toContain("−€7.00");
    expect(en).toContain('aria-label="Remove coupon BIENVENIDA10"');
  });
});

describe("a coupon the online discount beats", () => {
  const html = line(
    {
      line: "beaten",
      code: "BIENVENIDA10",
      codeToSend: "BIENVENIDA10",
      beaten: true,
    },
    null,
  );

  test("it says the coupon does not add, in a line that is read out and shown, and keeps a Quitar", () => {
    expect(html).toMatch(
      /<p aria-live="polite" class="[^"]*text-sm[^"]*">Ya tienes un descuento igual o mayor por pagar online, así que el cupón no se aplica\.<\/p>/,
    );
    expect(html).not.toContain('class="sr-only"');
    expect(html).toContain('aria-label="Quitar el cupón BIENVENIDA10"');
  });

  test("it takes no amount off: there is none to show", () => {
    expect(html).not.toContain("−");
  });
});

describe("a question in flight, from a code she did not type here", () => {
  test("a spinner and the words, and no field to type in", () => {
    const html = line({ line: "checking", code: "BIENVENIDA10", busy: true });
    expect(html).toContain("animate-spin");
    expect(html).toContain("Cupón BIENVENIDA10");
    expect(html).toContain("Comprobando el cupón…");
    expect(html).not.toContain("<input");
    // Nothing to press while it is checked.
    expect(html).not.toContain("Quitar");
  });
});

describe("a refusal brings the field back with the code that failed", () => {
  const view = (over: Partial<CouponView> = {}): CouponView => ({
    ...VIEW,
    line: "error",
    code: "NOPE12",
    rejected: "NOPE12",
    notice: "invalid",
    ...over,
  });
  const html = line(view());

  test("the input is labelled, holds the code, and is built not to zoom a phone or to be mis-typed", () => {
    expect(html).toMatch(/<label for="([^"]+)"[^>]*>Código del cupón<\/label>/);
    const id = /<label for="([^"]+)"/.exec(html)![1];
    const input = /<input[^>]*>/.exec(html)![0];
    expect(input).toContain(`id="${id}"`);
    expect(input).toContain('value="NOPE12"');
    expect(input).toContain('type="text"');
    expect(input).toContain('maxLength="32"');
    expect(input).toContain('autoCapitalize="characters"');
    expect(input).toContain('autoComplete="off"');
    expect(input).toContain('spellCheck="false"');
    // 16 px on a phone (iOS zooms the page for anything smaller) and 14 from md up.
    expect(input).toMatch(/class="[^"]*\btext-base\b[^"]*\bmd:text-sm\b[^"]*"/);
    expect(input).not.toMatch(/class="[^"]*(^|\s)text-sm(\s|")/);
  });

  test("the error is an alert, tied to the field", () => {
    const input = /<input[^>]*>/.exec(html)![0];
    const alert = /<p id="([^"]+)" role="alert"[^>]*>([^<]*)<\/p>/.exec(html)!;
    expect(alert[2]).toBe("Este cupón no es válido.");
    expect(input).toContain('aria-invalid="true"');
    expect(input).toContain(`aria-describedby="${alert[1]}"`);
  });

  test("Enter applies: the field is a form, and its button is the submit", () => {
    expect(html).toMatch(/<form[^>]*noValidate/);
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*>/);
    expect(html).toContain("Aplicar");
  });

  test("she can close it", () => {
    expect(html).toMatch(/<button[^>]*type="button"[^>]*>Cerrar<\/button>/);
  });

  test("every reason has its own words, in both languages", () => {
    for (const locale of ["es", "en"] as const) {
      const texts = new Set<string>();
      for (const notice of COUPON_NOTICE_KEYS) {
        const out = line(view({ notice }), null, locale);
        const text = /role="alert"[^>]*>([^<]*)</.exec(out)?.[1];
        expect(text?.trim() ?? "").not.toBe("");
        texts.add(text!);
      }
      expect(texts.size).toBe(COUPON_NOTICE_KEYS.length);
    }
  });

  test("the words of the brief", () => {
    const said = (notice: CouponView["notice"]) =>
      /role="alert"[^>]*>([^<]*)</.exec(line(view({ notice })))![1];
    expect(said("invalid")).toBe("Este cupón no es válido.");
    expect(said("notForTreatment")).toBe("No se aplica a este tratamiento.");
    expect(said("notForBooking")).toBe("No está disponible para esta reserva.");
    // The one condition she is told: where to go and what to do there.
    expect(said("needsNewsletter")).toContain("«Tus datos»");
    expect(said("needsNewsletter")).toContain(
      "marca la casilla de novedades y ofertas",
    );
    expect(said("couldNotCheck")).toBe(
      "No hemos podido comprobarlo ahora. Puedes pagar el precio normal o volver a intentarlo.",
    );
    expect(said("rateLimited")).toBe(
      "Demasiados intentos. Espera unos minutos.",
    );
  });

  test("a payment that was not made says so after the reason", () => {
    const out = line(view({ nothingCharged: true, notice: "invalid" }));
    expect(out).toContain("Este cupón no es válido. No se ha cobrado nada.");
  });

  test("a refusal that arrives on its own does not take the focus", () => {
    expect(html).not.toContain("autofocus");
  });
});

describe("the field while a check runs", () => {
  const checking = render(
    <CouponField
      view={{ ...VIEW, line: "checking", code: "BIENVENIDA10", busy: true }}
      autoFocus={false}
      onApply={noop}
      onClose={noop}
    />,
  );

  test("it is read-only and busy, NOT disabled (a disabled field drops the focus it has), with a spinner", () => {
    const input = /<input[^>]*>/.exec(checking)![0];
    expect(input).toContain("readOnly");
    expect(input).toContain('aria-busy="true"');
    expect(input).not.toMatch(/\sdisabled/);
    expect(checking).toContain("animate-spin");
  });

  test("Apply and Cerrar are off, so nothing is asked twice", () => {
    const buttons = [...checking.matchAll(/<button[^>]*>/g)].map((m) => m[0]);
    expect(buttons).toHaveLength(2);
    for (const button of buttons) expect(button).toContain("disabled");
  });
});

describe("while the confirmation is in flight the coupon cannot be changed", () => {
  const frozen = (view: Partial<CouponView>) => line({ frozen: true, ...view });

  test("the prompt is off", () => {
    const html = frozen({});
    expect(html).toMatch(
      /<button[^>]*disabled[^>]*>¿Tienes un cupón\?<\/button>/,
    );
  });

  test("Quitar is off", () => {
    const html = frozen({
      line: "applied",
      code: "BIENVENIDA10",
      codeToSend: "BIENVENIDA10",
    });
    expect(html).toMatch(
      /<button[^>]*aria-label="Quitar el cupón BIENVENIDA10"[^>]*disabled|<button[^>]*disabled[^>]*aria-label="Quitar el cupón BIENVENIDA10"/,
    );
  });

  test("the field only reads, and Apply and Cerrar are off", () => {
    const html = render(
      <CouponField
        view={{
          ...VIEW,
          line: "error",
          code: "NOPE12",
          rejected: "NOPE12",
          notice: "invalid",
          frozen: true,
        }}
        autoFocus={false}
        onApply={noop}
        onClose={noop}
      />,
    );
    expect(/<input[^>]*>/.exec(html)![0]).toContain("readOnly");
    const buttons = [...html.matchAll(/<button[^>]*>/g)].map((m) => m[0]);
    expect(buttons).toHaveLength(2);
    for (const button of buttons) expect(button).toContain("disabled");
  });

  test("when it is not in flight, nothing is off", () => {
    const html = line({});
    expect(html).not.toContain("disabled");
  });
});

describe("focus follows what she did", () => {
  const SOURCE = readFileSync(join(import.meta.dir, "coupon-line.tsx"), "utf8");

  test("after Apply succeeds the focus goes to Remove, and only then", () => {
    // Set by her Apply, not by anything else.
    expect(SOURCE).toMatch(
      /onApply=\{\(text\) => \{\s*focusRemove\.current = true;/,
    );
    expect(SOURCE.match(/focusRemove\.current = true/g)).toHaveLength(1);
    // Taken once the line is a coupon in force, onto the Remove button.
    expect(SOURCE).toMatch(
      /view\.line === "applied" \|\| view\.line === "beaten"\)\s*\{\s*focusRemove\.current = false;\s*removeRef\.current\?\.focus\(\);/,
    );
    expect(SOURCE).toMatch(/<button\s+ref=\{removeRef\}/);
    // And dropped when it did not become a coupon: a later coupon that
    // arrives on its own never takes the focus.
    expect(SOURCE).toMatch(
      /view\.line === "error" \|\| view\.line === "prompt"\)\s*\{[^}]*focusRemove\.current = false/,
    );
  });

  test("after Quitar or Cerrar the focus returns to the prompt", () => {
    expect(SOURCE.match(/focusPrompt\.current = true/g)).toHaveLength(2);
  });
});

describe("a retry after a refusal never blanks the field", () => {
  const field = (over: Partial<CouponView>) =>
    render(
      <CouponField
        view={{ ...VIEW, ...over }}
        autoFocus={false}
        onApply={noop}
        onClose={noop}
      />,
    );
  const value = (html: string) => /<input[^>]*value="([^"]*)"/.exec(html)?.[1];

  test("after a refusal it holds the code that failed", () => {
    expect(
      value(
        field({
          line: "error",
          code: "NOPE12",
          rejected: "NOPE12",
          notice: "invalid",
        }),
      ),
    ).toBe("NOPE12");
  });

  test("while the retry is checked (the refusal is cleared, the code is the one being asked about) it still holds that code", () => {
    expect(
      value(
        field({ line: "checking", code: "NOPE12", rejected: null, busy: true }),
      ),
    ).toBe("NOPE12");
  });

  test("a field opened by her on nothing starts empty", () => {
    expect(value(field({ line: "prompt" }))).toBe("");
  });

  test("the field is rebuilt when the line changes from a refusal to a check, and starts from the code, not from what was cleared", () => {
    const SOURCE = readFileSync(
      join(import.meta.dir, "coupon-line.tsx"),
      "utf8",
    );
    expect(SOURCE).toMatch(
      /useState\(view\.rejected \?\? view\.code \?\? ""\)/,
    );
  });
});

describe("the card does not jump while a coupon is checked", () => {
  test("the words «Comprobando el cupón…» are for a screen reader only: the spinner is what is seen", () => {
    const html = line({ line: "checking", code: "BIENVENIDA10", busy: true });
    expect(html).toContain("animate-spin");
    expect(html).toMatch(
      /<p aria-live="polite" class="sr-only">Comprobando el cupón…<\/p>/,
    );
  });

  test("a coupon in force is announced, not repeated on screen", () => {
    const html = line(
      { line: "applied", code: "BIENVENIDA10", codeToSend: "BIENVENIDA10" },
      "7,00 €",
    );
    expect(html).toMatch(
      /<p aria-live="polite" class="sr-only">Cupón BIENVENIDA10/,
    );
  });

  test("only the coupon the online discount beats says something on screen", () => {
    const html = line(
      {
        line: "beaten",
        code: "BIENVENIDA10",
        codeToSend: "BIENVENIDA10",
        beaten: true,
      },
      null,
    );
    expect(html).toMatch(
      /<p aria-live="polite" class="text-petroleum-500[^"]*">Ya tienes un descuento igual o mayor por pagar online, así que el cupón no se aplica\.<\/p>/,
    );
  });
});

describe("the discount is not drawn in red, which is for what is wrong", () => {
  test("the amount of a coupon in force is petroleum", () => {
    const html = line(
      { line: "applied", code: "BIENVENIDA10", codeToSend: "BIENVENIDA10" },
      "7,00 €",
    );
    expect(html).toMatch(
      /<span class="[^"]*text-petroleum-700[^"]*[^>]*>−7,00 €<\/span>/,
    );
    expect(html).not.toContain("red");
  });

  test("an error still is red", () => {
    const html = line({
      line: "error",
      code: "NOPE12",
      rejected: "NOPE12",
      notice: "invalid",
    });
    expect(html).toContain("text-red-600");
  });
});

describe("the row has an address, so the form can bring it into view", () => {
  test("a fixed id on its root, with room under a sticky header", () => {
    const html = line({});
    expect(html).toContain('id="booking-coupon-row"');
    expect(html).toMatch(/id="booking-coupon-row" class="[^"]*scroll-mt-24/);
  });
});
