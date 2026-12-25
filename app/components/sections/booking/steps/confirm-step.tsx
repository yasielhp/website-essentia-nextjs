"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import type { BookableService } from "@/data/services-data";
import {
  facialTreatments,
  manualTherapyTreatments,
} from "@/data/services-data";
import type { DetailsState } from "@/types";
import { insforge } from "@/lib/insforge";
import { treatmentForTier } from "@/lib/treatments/match";
import { getPublicPaymentSettings } from "@/actions/payment-settings";
import {
  DEFAULT_PAYMENT_SETTINGS,
  fullPaymentCharge,
  type PaymentSettings,
} from "@/lib/payments/amounts";
import { priceBlock } from "@/lib/coupons/step-price";
import type { CouponView } from "@/lib/coupons/step-state";
import { formatCalendarDay, type SupportedLocale } from "@/utils/format";
import { PriceSummary } from "./price-summary";
import type { GiftLineProps } from "./gift-line";
import { PayInFullNote } from "../pay-in-full-note";

/**
 * Finds the treatment behind the chosen tier.
 *
 * Tiers live in the database and carry a label but no description or photo of
 * their own, while the treatment copy is translated and lives in the messages.
 * The two meet on the title, which is what the tier label is set to.
 */
function treatmentByLabel(label: string | null) {
  return treatmentForTier(
    [...manualTherapyTreatments, ...facialTreatments],
    label,
  );
}

export function ConfirmStep({
  service,
  tierLabel,
  duration,
  tierId,
  price,
  priceOnline,
  date,
  time,
  details,
  staffName,
  coupon,
  gift,
}: {
  service: BookableService;
  tierLabel: string | null;
  duration: string;
  /** Read live so a price edited in the dashboard applies to this booking. */
  tierId?: string | null;
  price: number | null;
  /** The online price of the chosen session type, straight from the tier. */
  priceOnline?: number | null;
  date: Date | null;
  time: string | null;
  details: DetailsState;
  staffName?: string | null;
  /**
   * The coupon row: what it shows (`couponView`) and what she can do. The
   * state lives in the form, not here: the button to the bank and the last
   * step need it, and this step is gone from the page when she goes back.
   */
  coupon: {
    view: CouponView;
    onApply: (text: string) => void;
    onRemove: () => void;
    onDismiss: () => void;
  };
  /** The gift card row, the same way. */
  gift: Omit<GiftLineProps, "amountText">;
}) {
  const t = useTranslations("booking.confirmStep");
  const tGift = useTranslations("booking.giftStep");
  const tt = useTranslations("booking.durationStep");
  const tCards = useTranslations("wellness.treatments");
  const tServices = useTranslations("booking.serviceStep");
  const locale = useLocale();

  const treatment = treatmentByLabel(tierLabel);
  const cardKey = treatment
    ? manualTherapyTreatments.some((m) => m.id === treatment.id)
      ? `manualTherapiesCards.${treatment.id}`
      : `facialCards.${treatment.id}`
    : null;

  const heading = tierLabel ?? service.title;
  const summary =
    cardKey && tCards.has(`${cardKey}.description`)
      ? tCards(`${cardKey}.description`)
      : null;
  const image = treatment?.thumbnail ?? service.image;

  // Both prices are re-read here rather than carried from the step that chose
  // the session type: a price edited in the dashboard mid-booking should apply
  // to the booking being made, and the server charges the current one anyway.
  const [livePrices, setLivePrices] = useState<{
    centre: number | null;
    online: number | null;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (
      tierId
        ? insforge.database
            .from("service_tiers")
            .select("price_eur, price_center_eur")
            .eq("id", tierId)
            .limit(1)
        : Promise.resolve({ data: null })
    ).then(({ data }) => {
      const row = (
        data as
          { price_eur: number | null; price_center_eur: number | null }[] | null
      )?.[0];
      if (cancelled || !row) return;
      setLivePrices({
        centre: row.price_center_eur ?? row.price_eur,
        online: row.price_eur ?? row.price_center_eur,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [tierId]);

  // The online discount is the centre's to change, so it is read, not baked in.
  const [settings, setSettings] = useState<PaymentSettings>(
    DEFAULT_PAYMENT_SETTINGS,
  );
  useEffect(() => {
    getPublicPaymentSettings()
      .then(setSettings)
      .catch(() => {});
  }, []);

  const listPrice = livePrices?.online ?? priceOnline ?? price;
  // The only way to pay online: the whole price, now. The server charges the
  // same number from the same tier and settings.
  const full =
    listPrice != null && listPrice > 0
      ? fullPaymentCharge(listPrice, settings)
      : null;
  // With the server's answer about a coupon the lines are ITS cents; without
  // one they are the figures above, as they have always been.
  const block = priceBlock({
    normal:
      listPrice != null && full
        ? { listEur: listPrice, chargeEur: full.chargeEur }
        : null,
    preview: coupon.view.preview,
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-5 rounded-2xl bg-white p-6">
        <p className="text-petroleum-400 text-xs tracking-wider uppercase">
          {tServices(`services.${service.id}.title`)}
        </p>

        {/* The treatment, not the service it belongs to. The picture only
            from md up: on a phone it squeezes the text into a narrow column. */}
        <div className="flex items-start gap-4">
          <div className="relative hidden size-16 shrink-0 overflow-hidden rounded-xl md:block">
            <Image
              src={image}
              alt={heading}
              fill
              sizes="64px"
              className="object-cover"
            />
          </div>
          <div>
            <p className="text-petroleum-700 font-medium">{heading}</p>
            {summary && (
              <p className="text-petroleum-400 mt-1 text-sm leading-relaxed">
                {summary}
              </p>
            )}
          </div>
        </div>

        {/* Booking details, in three groups: when, who, where and with whom.
            On a phone the label sits over its value; from md up, one row each,
            the label on the left and the value on the right. */}
        {[
          [
            {
              label: t("date"),
              value: date
                ? formatCalendarDay(date, locale as SupportedLocale, {
                    weekday: "long",
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                  })
                : t("toBeConfirmed"),
            },
            { label: t("time"), value: time ?? t("toBeConfirmed") },
          ],
          [
            {
              label: t("name"),
              value: `${details.firstName} ${details.lastName}`,
            },
            { label: t("email"), value: details.email },
            { label: t("phone"), value: details.phone },
          ],
          [
            { label: t("location"), value: t("atTheCenter") },
            ...(staffName
              ? [{ label: tt("staffLabel"), value: staffName }]
              : []),
          ],
        ].map((group) => (
          <dl
            key={group[0].label}
            className="border-sand-100 flex flex-col gap-3 border-t pt-4"
          >
            {group.map(({ label, value }) => (
              <div
                key={label}
                className="md:flex md:items-baseline md:justify-between md:gap-6"
              >
                <dt className="text-petroleum-400 text-xs md:text-sm">
                  {label}
                </dt>
                <dd className="text-petroleum-700 min-w-0 text-sm break-words md:text-right">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        ))}

        {/* What it costs: Price, Coupon, Total */}
        <PriceSummary
          duration={duration}
          block={block}
          onlinePercent={settings.fullPaymentDiscountPercent}
          coupon={coupon}
          gift={gift}
        />
      </div>

      {/* How she pays: one way, the whole price now, already shown above as
          "Pagas ahora". What is left to say is the rule. */}
      <div className="flex flex-col gap-3 rounded-2xl bg-white p-6">
        <p className="text-petroleum-700 text-sm font-medium">
          {t("paymentHeading")}
        </p>
        {gift.view.line === "applied" ? (
          <p className="text-petroleum-500 text-sm leading-relaxed">
            {tGift("note")}
          </p>
        ) : (
          <>
            <PayInFullNote />
            <p className="text-petroleum-500 text-sm leading-relaxed">
              {t("cancellationNote")}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
