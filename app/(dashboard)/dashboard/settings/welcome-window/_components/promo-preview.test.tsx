import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../../../messages/es/dashboard.json";
import en from "../../../../../../messages/en/dashboard.json";
import esCommon from "../../../../../../messages/es/common.json";
import enCommon from "../../../../../../messages/en/common.json";
import type { DiscountLabel } from "@/lib/coupons/list-view";
import type { PromoText } from "@/lib/promo/schema";
import { PromoPreview } from "./promo-preview";

/**
 * The picture of the window. Its chip says what the coupon takes off with the
 * very words of the real window (`common.promoModal`), and the two lines that
 * say where the button leads and which coupon it keeps are UNDER the picture,
 * as plain text a screen reader reads, not inside the frame that is hidden
 * from one.
 */

const text = (over: Partial<PromoText> = {}): PromoText => ({
  eyebrow: "Bienvenida",
  title: "10 % en tu primera sesión",
  body: "Reserva online.",
  button: "Reservar",
  url: "",
  ...over,
});

const render = (
  props: {
    text?: PromoText;
    code?: string | null;
    discount?: DiscountLabel | null;
    /** The language of the text being previewed (the tab on screen). */
    language?: "es" | "en";
  } = {},
  /** The language of the dashboard itself: the administrator's. */
  locale: "es" | "en" = "es",
) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ dashboard: locale === "es" ? es : en }}
    >
      <PromoPreview
        text={props.text ?? text()}
        code={props.code === undefined ? "BIENVENIDA10" : props.code}
        discount={props.discount}
        language={props.language ?? locale}
      />
    </NextIntlClientProvider>,
  );

/** The two lines under the picture begin here: the frame is everything before. */
const BELOW = '<div class="flex flex-col gap-1">';
/** The picture itself: what is inside the hidden frame. */
const frameOf = (html: string) =>
  html.slice(html.indexOf('<div aria-hidden="true"'), html.indexOf(BELOW));
/** What is outside it. */
const belowOf = (html: string) => html.slice(html.indexOf(BELOW));

describe("the chip of the coupon", () => {
  test("a percent says the figure alone, as the real window's chip says it", () => {
    const html = render({ discount: { kind: "percent", value: 10 } });
    expect(frameOf(html)).toContain("BIENVENIDA10");
    expect(frameOf(html)).toContain("<span>10 %</span>");
    // «de descuento» left the chip on 2026-12-07 (the owner's choice).
    expect(frameOf(html)).not.toContain("de descuento");
    const english = render({ discount: { kind: "percent", value: 10 } }, "en");
    expect(english).toContain("<span>10%</span>");
    expect(english).not.toContain("% off");
  });

  test("a fixed amount is money, in euros, from cents", () => {
    const html = render({ discount: { kind: "fixed", cents: 700 } });
    // As the real window prints it: the same function makes the amount.
    expect(frameOf(html)).toMatch(/<span>7(,00)?\s€<\/span>/);
    expect(render({ discount: { kind: "fixed", cents: 700 } }, "en")).toContain(
      "<span>€7</span>",
    );
  });

  test("the chip is the code, a dot and the discount, in one dashed pill", () => {
    const html = render({ discount: { kind: "percent", value: 25 } });
    expect(frameOf(html)).toMatch(
      /border-dashed[^>]*>\s*<span[^>]*>BIENVENIDA10<\/span><span aria-hidden="true">·<\/span><span>25 %<\/span>/,
    );
  });

  test("with no discount known (the list is still loading, or the coupon is not in it) the chip is the code alone", () => {
    const html = render({ discount: null });
    expect(frameOf(html)).toContain("BIENVENIDA10");
    expect(frameOf(html)).not.toContain("de descuento");
    expect(frameOf(html)).not.toContain("·");
    expect(render({})).not.toContain("de descuento");
  });

  test("with no coupon there is no chip at all", () => {
    const html = render({
      code: null,
      discount: { kind: "percent", value: 10 },
    });
    expect(html).not.toContain("de descuento");
    expect(html).not.toContain("border-dashed px-4");
  });

  test("the chip speaks the language of the TEXT on screen, not the dashboard's", () => {
    // A Spanish dashboard previewing the English tab: the visitor would read
    // "10%" and "€7" there (not «10 %» and «7 €»), next to the English title.
    const percent = render(
      { discount: { kind: "percent", value: 10 }, language: "en" },
      "es",
    );
    expect(frameOf(percent)).toContain("<span>10%</span>");
    expect(frameOf(percent)).not.toContain("<span>10 %</span>");
    expect(
      frameOf(
        render(
          { discount: { kind: "fixed", cents: 700 }, language: "en" },
          "es",
        ),
      ),
    ).toContain("<span>€7</span>");
    // and the other way round: an English dashboard, the Spanish tab
    const spanish = render(
      { discount: { kind: "fixed", cents: 700 }, language: "es" },
      "en",
    );
    expect(frameOf(spanish)).toMatch(/<span>7(,00)?\s€<\/span>/);
    expect(frameOf(spanish)).not.toContain("€7");
    // the dashboard's own sentences below the frame stay in the dashboard's language
    expect(belowOf(percent)).toContain("Lleva a: reservar (por defecto)");
  });

  test("it uses the site's own words, so they cannot drift", () => {
    expect(esCommon.promoModal.chipFixed).toBe("{amount}");
    expect(enCommon.promoModal.chipFixed).toBe("{amount}");
    expect(esCommon.promoModal.chipPercent).toBe("{value} %");
    expect(enCommon.promoModal.chipPercent).toBe("{value}%");
  });
});

describe("where the button leads, and the coupon it keeps: under the frame", () => {
  test("the frame holds the window and neither line", () => {
    const html = render({ text: text({ url: "/es/bienestar" }) });
    expect(frameOf(html)).not.toContain("Lleva a");
    expect(frameOf(html)).not.toContain("Guarda el cupón");
  });

  test("the lines are below it, as plain text and not hidden from a screen reader", () => {
    const below = belowOf(render({ text: text({ url: "/es/bienestar" }) }));
    expect(below).toContain("Lleva a: /es/bienestar");
    expect(below).toContain(
      "Guarda el cupón BIENVENIDA10 para el paso de pago",
    );
    expect(below).not.toContain("aria-hidden");
  });

  test("by default the button leads to booking; an address that is not one says so", () => {
    expect(belowOf(render())).toContain("Lleva a: reservar (por defecto)");
    expect(belowOf(render({ text: text({ url: "javascript:x" }) }))).toContain(
      "La dirección no es válida",
    );
  });

  test("another site's address says it opens in a new tab; this site's does not", () => {
    expect(
      belowOf(render({ text: text({ url: "https://example.com/oferta" }) })),
    ).toContain(
      "Lleva a: https://example.com/oferta (se abre en una pestaña nueva)",
    );
    const own = belowOf(render({ text: text({ url: "/es/bienestar" }) }));
    expect(own).not.toContain("pestaña nueva");
    expect(
      belowOf(render({ text: text({ url: "https://example.com/x" }) }, "en")),
    ).toContain("(opens in a new tab)");
  });

  test("no coupon keeps nothing", () => {
    expect(belowOf(render({ code: null }))).not.toContain("Guarda el cupón");
  });
});

describe("it is still only a picture", () => {
  test("the frame is hidden from screen readers and holds nothing to press", () => {
    const html = render({ discount: { kind: "percent", value: 10 } });
    expect(html).toContain('<div aria-hidden="true"');
    expect(frameOf(html)).not.toContain("<a ");
    expect(frameOf(html)).not.toContain("<button");
  });

  test("the preview's note says so in the owner's words, in both languages", () => {
    expect(es.settings.welcomeWindow.preview.note).toContain(
      "Es solo una vista previa: no se puede pulsar.",
    );
    expect(en.settings.welcomeWindow.preview.note).toContain(
      "It is only a preview: it cannot be pressed.",
    );
  });
});
