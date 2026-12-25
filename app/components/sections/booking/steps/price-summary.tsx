"use client";

import { useLocale, useTranslations } from "next-intl";
import type { PriceBlock } from "@/lib/coupons/step-price";
import { formatPrice, type SupportedLocale } from "@/utils/format";
import { CouponLine, type CouponLineProps } from "./coupon-line";
import { GiftLine, type GiftLineProps } from "./gift-line";

/**
 * What the booking costs, at the foot of the payment step: ALWAYS three lines,
 * Price, Coupon and Total, with the online discount's own line between the
 * first two only when that discount is the price in play.
 *
 * It draws numbers it is handed (`priceBlock`, `step-price.ts`): with the
 * server's answer about a coupon they are that answer's cents, and without one
 * they are today's figures. It computes nothing itself: no percent, no
 * subtraction, so a total can never differ from the one the bank is asked for.
 *
 * A gift card in force pays for the whole session: the discount and the coupon
 * have nothing left to act on (Terms, 3.6), so their lines go and the total is
 * nothing.
 */
export function PriceSummary({
  duration,
  block,
  onlinePercent,
  coupon,
  gift,
}: {
  duration: string;
  /** The figures, or null while the price is not known (nothing is drawn). */
  block: PriceBlock | null;
  /** The online discount, as the centre sets it, for the label of its line. */
  onlinePercent: number;
  coupon: Omit<CouponLineProps, "amountText">;
  gift: Omit<GiftLineProps, "amountText">;
}) {
  const t = useTranslations("booking.confirmStep");
  const locale = useLocale() as SupportedLocale;
  const money = (eur: number) => formatPrice(eur, locale);
  const byGift = gift.view.line === "applied";

  return (
    <div className="border-sand-100 flex flex-col gap-2 border-t pt-4">
      {duration && (
        <div className="flex items-baseline justify-between text-sm">
          <span className="text-petroleum-400">{t("durationLabel")}</span>
          <span className="text-petroleum-700">{duration}</span>
        </div>
      )}
      {block && (
        <>
          <div className="flex items-baseline justify-between text-sm">
            <span className="text-petroleum-400">{t("priceLabel")}</span>
            <span className="text-petroleum-700">{money(block.listEur)}</span>
          </div>
          {/* Only when the settings give a discount for paying online, and it
              is the one that applies */}
          {!byGift && block.onlineDiscountEur > 0 && (
            <div className="flex items-baseline justify-between text-sm">
              <span className="text-petroleum-400">{t("discountLabel")}</span>
              <span className="text-petroleum-700">
                −{money(block.onlineDiscountEur)}
                {onlinePercent > 0 && (
                  <> {t("discountPercent", { percent: onlinePercent })}</>
                )}
              </span>
            </div>
          )}
          {!byGift && (
            <CouponLine
              {...coupon}
              amountText={
                block.couponDiscountEur > 0
                  ? money(block.couponDiscountEur)
                  : null
              }
            />
          )}
          <GiftLine {...gift} amountText={money(block.listEur)} />
          <div className="border-sand-100 flex items-baseline justify-between border-t pt-2">
            <span className="text-petroleum-700 font-medium">
              {t("payNowLabel")}
            </span>
            <span className="font-display text-petroleum-700 text-xl">
              {money(byGift ? 0 : block.totalEur)}
            </span>
          </div>
        </>
      )}
    </div>
  );
}
