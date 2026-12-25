"use client";

import { useTranslations } from "next-intl";
import { formatPrice, type SupportedLocale } from "@/utils/format";
import type { CouponRow } from "@/lib/coupons/booking-coupon-line";

/**
 * The coupon of a booking, in a card of its own beside «Pago online» (the
 * owner's, 2026-12-25): the code, the price without it, what it took off and
 * the total. Whether that was paid is not repeated here: the strip above says
 * it.
 *
 * Each figure has its name, and the discount carries the true minus sign, so
 * nothing depends on colour. A cancelled booking's figures are muted and a note
 * says in words that its use is free again.
 *
 * When somebody changed the booking's price after the order (the edit screen
 * re-prices a booking whose session type or place changes), the use still says
 * what it was priced at, and a note gives the price the booking holds now, so
 * the card never contradicts the strip.
 *
 * It draws what it is given and computes nothing: the amounts come from the
 * use's own photo (`couponRowOf`).
 */
export function CouponCard({
  row,
  locale,
}: {
  row: CouponRow;
  locale: SupportedLocale;
}) {
  const t = useTranslations("dashboard.bookings.coupon");
  const price = (eur: number) => formatPrice(eur, locale);
  const facts = [
    { key: "code", value: row.code },
    { key: "list", value: price(row.listEur) },
    { key: "discount", value: `−${price(row.discountEur)}` },
    { key: "total", value: price(row.totalEur) },
  ] as const;

  return (
    <div className="border-sand-200 rounded-2xl border bg-white p-6">
      <h2 className="text-petroleum-500 mb-4 text-sm font-semibold">
        {t("title")}
      </h2>
      <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {facts.map(({ key, value }) => (
          <div key={key} className="flex min-w-0 flex-col gap-0.5">
            <dt className="text-petroleum-400 text-xs">{t(key)}</dt>
            <dd
              className={`text-sm break-words ${row.dimmed ? "text-petroleum-400" : "text-petroleum-700"}`}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {row.priceNowEur !== null && (
        <p className="text-petroleum-500 mt-4 text-xs">
          {t("repriced", { price: price(row.priceNowEur) })}
        </p>
      )}
      {row.dimmed && (
        <p className="text-petroleum-500 mt-4 text-xs">{t("cancelled")}</p>
      )}
    </div>
  );
}
