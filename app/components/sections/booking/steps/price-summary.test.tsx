import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import en from "../../../../../messages/en/booking.json";
import es from "../../../../../messages/es/booking.json";
import type { PreviewCouponOk } from "@/lib/coupons/preview";
import { priceBlock } from "@/lib/coupons/step-price";
import type { CouponView } from "@/lib/coupons/step-state";
import type { GiftView } from "../use-gift-step";
import { PriceSummary } from "./price-summary";

const NO_GIFT: GiftView = {
  line: "prompt",
  code: null,
  error: null,
  treatment: null,
};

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

const APPLIED: PreviewCouponOk = {
  ok: true,
  code: "BIENVENIDA10",
  discountType: "percent",
  discountValue: 10,
  listCents: 7000,
  chargeCents: 6300,
  couponDiscountCents: 700,
  onlineDiscountCents: 0,
  source: "coupon",
  couponBeaten: false,
};
const BEATEN: PreviewCouponOk = {
  ...APPLIED,
  onlineDiscountCents: 700,
  source: "online",
  couponBeaten: true,
};

function render(
  view: Partial<CouponView>,
  {
    normal = { listEur: 70, chargeEur: 70 },
    onlinePercent = 0,
    locale = "es",
    gift = NO_GIFT,
  }: {
    normal?: { listEur: number; chargeEur: number } | null;
    onlinePercent?: number;
    locale?: "es" | "en";
    gift?: GiftView;
  } = {},
) {
  const merged = { ...VIEW, ...view };
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ booking: locale === "es" ? es : en }}
    >
      <PriceSummary
        duration="50 min"
        block={priceBlock({ normal, preview: merged.preview })}
        onlinePercent={onlinePercent}
        coupon={{
          view: merged,
          onApply: () => {},
          onRemove: () => {},
          onDismiss: () => {},
        }}
        gift={{
          view: gift,
          frozen: false,
          onApply: () => {},
          onRemove: () => {},
        }}
      />
    </NextIntlClientProvider>,
  );
}

/** The text of the page as it is SEEN, in reading order, tags removed. */
const text = (html: string) =>
  html
    .replace(/<(span|p)[^>]*class="sr-only"[^>]*>[^<]*<\/\1>/g, "")
    .replace(/<[^>]+>/g, "|")
    .replace(/\|+/g, "|");

describe("always three lines: Price, Coupon, Total", () => {
  test("with no coupon: the price, the prompt in the coupon's place, the total", () => {
    const html = render({});
    const t = text(html);
    expect(t.indexOf("Precio")).toBeGreaterThan(-1);
    expect(t.indexOf("¿Tienes un cupón?")).toBeGreaterThan(t.indexOf("Precio"));
    expect(t.indexOf("Pagas ahora")).toBeGreaterThan(
      t.indexOf("¿Tienes un cupón?"),
    );
    expect(html).toContain("70,00");
    expect(html).not.toContain("Descuento");
  });

  test("with a coupon: its line carries the amount, and the Total is the server's number", () => {
    const html = render({
      line: "applied",
      code: "BIENVENIDA10",
      codeToSend: "BIENVENIDA10",
      preview: APPLIED,
    });
    const t = text(html);
    expect(t).toContain("Precio|70,00");
    expect(t).toContain("Cupón BIENVENIDA10");
    expect(t).toContain("−7,00");
    expect(t.indexOf("Cupón BIENVENIDA10")).toBeLessThan(
      t.indexOf("Pagas ahora"),
    );
    expect(t).toMatch(/Pagas ahora\|63,00/);
    // No online line: the discounts do not add.
    expect(html).not.toContain("Descuento");
  });

  test("the online discount, when it is in play, keeps its own line between Price and Coupon", () => {
    const html = render(
      {},
      { normal: { listEur: 70, chargeEur: 66.5 }, onlinePercent: 5 },
    );
    const t = text(html);
    expect(t).toContain("Descuento");
    expect(t).toContain("−3,50");
    // Spanish writes the percent with a space, a non-breaking one.
    expect(t).toContain("(−5 %)");
    expect(t.indexOf("Descuento")).toBeLessThan(t.indexOf("¿Tienes un cupón?"));
    expect(t).toMatch(/Pagas ahora\|66,50/);
  });

  test("a coupon the online discount beats: the online line, the note, the server's total, and a way to remove it", () => {
    const html = render(
      {
        line: "beaten",
        code: "BIENVENIDA10",
        codeToSend: "BIENVENIDA10",
        beaten: true,
        preview: BEATEN,
      },
      { onlinePercent: 10 },
    );
    const t = text(html);
    expect(t).toContain("Descuento|−7,00");
    expect(t).toContain("(−10 %)");
    expect(t).toContain(
      "Ya tienes un descuento igual o mayor por pagar online, así que el cupón no se aplica.",
    );
    expect(html).toContain('aria-label="Quitar el cupón BIENVENIDA10"');
    expect(t).toMatch(/Pagas ahora\|63,00/);
  });

  test("while a coupon is checked, the total is the normal price: the old coupon's number is never shown against a new price", () => {
    const html = render({
      line: "checking",
      code: "BIENVENIDA10",
      busy: true,
      preview: null,
    });
    expect(text(html)).toMatch(/Pagas ahora\|70,00/);
  });

  test("after a refusal the total is the normal price", () => {
    const html = render({
      line: "error",
      code: "NOPE12",
      rejected: "NOPE12",
      notice: "invalid",
    });
    expect(text(html)).toMatch(/Pagas ahora\|70,00/);
  });

  test("when no price is known, nothing of the price is drawn", () => {
    const html = render({}, { normal: null });
    expect(html).not.toContain("Pagas ahora");
    expect(html).not.toContain("¿Tienes un cupón?");
    expect(html).toContain("50 min");
  });
});

describe("the page says the amount to pay in one place, and it is the total", () => {
  test("the only text of the step that states a price is the Price, the discounts and the Total", () => {
    const html = render({
      line: "applied",
      code: "BIENVENIDA10",
      codeToSend: "BIENVENIDA10",
      preview: APPLIED,
    });
    const amounts = [...text(html).matchAll(/\d+,\d{2}/g)].map((m) => m[0]);
    expect(amounts).toEqual(["70,00", "7,00", "63,00"]);
  });
});

describe("in English", () => {
  test("the same three lines, money written the English way", () => {
    const html = render(
      {
        line: "applied",
        code: "BIENVENIDA10",
        codeToSend: "BIENVENIDA10",
        preview: APPLIED,
      },
      { locale: "en" },
    );
    const t = text(html);
    expect(t).toContain("Price|€70.00");
    expect(t).toContain("Coupon BIENVENIDA10");
    expect(t).toContain("−€7.00");
    expect(t).toMatch(/You pay now\|€63\.00/);
  });
});

describe("the percent beside the online discount is written as the language writes it", () => {
  const withDiscount = (locale: "es" | "en") =>
    text(
      render(
        {},
        {
          normal: { listEur: 70, chargeEur: 66.5 },
          onlinePercent: 5,
          locale,
        },
      ),
    );

  test("Spanish with a non-breaking space, so it never wraps between the number and the sign", () => {
    expect(withDiscount("es")).toContain("(−5 %)");
    expect(withDiscount("es")).not.toContain("(−5%)");
  });

  test("English without", () => {
    expect(withDiscount("en")).toContain("(−5%)");
  });

  test("with no percent set, nothing is written after the amount", () => {
    expect(
      text(render({}, { normal: { listEur: 70, chargeEur: 66.5 } })),
    ).not.toContain("(−");
  });
});

describe("a discount is not drawn in red, which is for what is wrong", () => {
  test("neither the online discount's line nor the coupon's", () => {
    const online = render(
      {},
      { normal: { listEur: 70, chargeEur: 66.5 }, onlinePercent: 5 },
    );
    const coupon = render({
      line: "applied",
      code: "BIENVENIDA10",
      codeToSend: "BIENVENIDA10",
      preview: APPLIED,
    });
    for (const html of [online, coupon]) {
      expect(html).not.toContain("red-");
    }
    expect(online).toContain("text-petroleum-700");
  });
});

describe("a gift card", () => {
  test("is asked for under the coupon", () => {
    const t = text(render({}));
    expect(t.indexOf("¿Tienes una tarjeta regalo?")).toBeGreaterThan(
      t.indexOf("¿Tienes un cupón?"),
    );
  });

  test("in force it pays for all of it: no coupon, no discount, nothing to pay", () => {
    const t = text(
      render(
        {},
        {
          normal: { listEur: 70, chargeEur: 66.5 },
          onlinePercent: 5,
          gift: { ...NO_GIFT, line: "applied", code: "ESS-ABCDEFGH" },
        },
      ),
    );
    expect(t).toContain("Tarjeta regalo ESS-ABCDEFGH");
    expect(t).toContain("−70,00");
    expect(t).toMatch(/Pagas ahora\|0,00/);
    expect(t).not.toContain("cupón");
    expect(t).not.toContain("Descuento");
  });

  test("for another treatment, it says which; the price stays the booking's", () => {
    const t = text(
      render(
        {},
        {
          locale: "en",
          gift: {
            line: "error",
            code: "ESS-ABCDEFGH",
            error: "wrong_treatment",
            treatment: "Aurum",
          },
        },
      ),
    );
    expect(t).toContain("This card is for Aurum");
    expect(t).toMatch(/You pay now\|€70\.00/);
  });
});
