"use client";

import { useTranslations } from "next-intl";
import { formatPrice, type SupportedLocale } from "@/utils/format";
import type { CouponRow } from "@/lib/coupons/booking-coupon-line";

/**
 * The coupon of a booking, as one line under the strip of facts that carries
 * its payment: «Coupon WELCOME10 · list price €50.00 · discount −€7.00 · total
 * with coupon €43.00 · Paid».
 *
 * A sentence of words, so nothing depends on colour or on a sign alone: each
 * figure is named, and the minus is the true minus sign with "discount" in
 * front of it. A cancelled booking's line is drawn in the muted text colour
 * and says in words that its use is free again; the dimming only supports the
 * note, it is not the note.
 *
 * When somebody changed the booking's price after the order (the edit screen
 * re-prices a booking whose session type or place changes), the use still says
 * what it was priced at, and a note gives the price the booking holds now, so the
 * line never contradicts the panel beside it.
 *
 * It draws what it is given and computes nothing: the amounts come from the
 * use's own photo, and the payment word from the same `effectivePayment` as
 * the badge above it (`couponRowOf`). The booking's price, what was paid and
 * what is owed stay where they were.
 */
export function CouponLine({
  row,
  locale,
}: {
  row: CouponRow;
  locale: SupportedLocale;
}) {
  const t = useTranslations("dashboard.bookings.coupon");
  const tPayment = useTranslations("dashboard.bookings.paymentStatus");
  const status = tPayment.has(row.paymentStatus)
    ? tPayment(row.paymentStatus)
    : row.paymentStatus;

  return (
    <div className="border-sand-200 mb-6 rounded-2xl border bg-white px-5 py-3">
      <p
        className={`text-sm ${row.dimmed ? "text-petroleum-400" : "text-petroleum-700"}`}
      >
        {t("line", {
          code: row.code,
          list: formatPrice(row.listEur, locale),
          discount: formatPrice(row.discountEur, locale),
          total: formatPrice(row.totalEur, locale),
          status,
        })}
      </p>
      {row.priceNowEur !== null && (
        <p className="text-petroleum-500 mt-1 text-xs">
          {t("repriced", { price: formatPrice(row.priceNowEur, locale) })}
        </p>
      )}
      {row.dimmed && (
        <p className="text-petroleum-500 mt-1 text-xs">{t("cancelled")}</p>
      )}
    </div>
  );
}
