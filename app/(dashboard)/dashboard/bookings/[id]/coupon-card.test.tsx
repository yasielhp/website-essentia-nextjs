import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../../messages/es/dashboard.json";
import en from "../../../../../messages/en/dashboard.json";
import type { CouponRow } from "@/lib/coupons/booking-coupon-line";
import { CouponCard } from "./coupon-card";

const row = (extra: Partial<CouponRow> = {}): CouponRow => ({
  code: "BIENVENIDA10",
  listEur: 70,
  discountEur: 7,
  totalEur: 63,
  dimmed: false,
  priceNowEur: null,
  ...extra,
});

const render = (extra: Partial<CouponRow> = {}, locale: "es" | "en" = "es") =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={{ dashboard: locale === "es" ? es : en }}
    >
      <CouponCard row={row(extra)} locale={locale} />
    </NextIntlClientProvider>,
  ).replace(/\u00a0/g, " ");

const facts = (html: string) =>
  [...html.matchAll(/<dt[^>]*>(.*?)<\/dt><dd[^>]*>(.*?)<\/dd>/g)].map((m) => [
    m[1],
    m[2],
  ]);

describe("the coupon of a booking", () => {
  test("is a card with the four facts, each with its name", () => {
    expect(render()).toContain(">Cupón</h2>");
    expect(facts(render())).toEqual([
      ["Código", "BIENVENIDA10"],
      ["Precio sin cupón", "70,00 €"],
      ["Descuento", "−7,00 €"],
      ["Total con cupón", "63,00 €"],
    ]);
    expect(facts(render({}, "en")).map(([name]) => name)).toEqual([
      "Code",
      "Price without coupon",
      "Discount",
      "Total with coupon",
    ]);
  });

  test("the notes come only when they are true: cancelled, and re-priced since", () => {
    expect(render()).not.toContain("<p");
    expect(render({ dimmed: true })).toContain("este uso ya no cuenta");
    expect(render({ priceNowEur: 90 })).toContain("ahora 90,00 €");
  });
});
