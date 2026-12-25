"use client";

import NextLink from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { legalHref } from "@/lib/legal-href";
import { Checkbox } from "@components/ui/input";
import { formatLongDate } from "@/utils/format";
import type { GiftCatalogItem } from "./catalog-model";
import type { GiftFormValues } from "./form-model";

/** The id the terms checkbox answers to, for the focus after a refusal. */
export const CONSENT_ID = "gift-consent";

/**
 * The last step: everything the buyer has said, to be read once before paying,
 * what it costs and the terms. Laid out as the booking's own confirmation: on
 * a phone the label sits over its value, from `md` up one row each.
 *
 * The price is the text the server wrote (`priceText`); the day is written
 * here, which is safe because this step is never in the server's HTML.
 */
export function GiftConfirm({
  item,
  values,
  expiry,
  deliveryTime,
  consent,
  consentError,
  onConsent,
}: {
  item: GiftCatalogItem;
  values: GiftFormValues;
  /** How long a card lasts and its last day if bought today; null says nothing. */
  expiry: { months: number; date: string } | null;
  /** The hour a scheduled card goes out from, written (`08:00`). */
  deliveryTime: string;
  consent: boolean;
  consentError: boolean;
  onConsent: (accepted: boolean) => void;
}) {
  const t = useTranslations("gifts.form");
  const tCatalog = useTranslations("gifts.catalog");
  const locale = useLocale() === "es" ? "es" : "en";
  const dedication = values.message.trim();

  const groups = [
    [
      { label: t("fields.senderName"), value: values.senderName.trim() },
      { label: t("fields.recipientName"), value: values.recipientName.trim() },
      ...(dedication
        ? [{ label: t("fields.message"), value: dedication }]
        : []),
    ],
    [
      {
        label: t("fields.recipientEmail"),
        value: values.recipientEmail.trim(),
      },
      {
        label: t("fields.delivery"),
        value:
          values.delivery === "date"
            ? t("scheduledFor", {
                date: formatLongDate(values.deliverOn, locale),
                time: deliveryTime,
              })
            : t("fields.deliveryNow"),
      },
      { label: t("fields.senderEmail"), value: values.senderEmail.trim() },
    ],
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-5 rounded-2xl bg-white p-6">
        <div>
          <p className="text-petroleum-400 text-xs tracking-wider uppercase">
            {tCatalog(`groups.${item.group}`)}
          </p>
          <p className="font-display text-petroleum-700 text-2xl">
            {item.name}
          </p>
          <p className="text-petroleum-400 mt-1 text-sm">
            {t("minutes", { minutes: item.minutes })}
          </p>
          {item.group === "iv" && (
            <p className="text-petroleum-500 mt-3 text-sm leading-relaxed">
              {t("assessmentNote")}
            </p>
          )}
        </div>

        {groups.map((group) => (
          <dl
            key={group[0]!.label}
            className="border-sand-100 flex flex-col gap-3 border-t pt-4"
          >
            {group.map(({ label, value }) => (
              <div
                key={label}
                className="md:flex md:items-baseline md:justify-between md:gap-6"
              >
                <dt className="text-petroleum-400 shrink-0 text-xs md:text-sm">
                  {label}
                </dt>
                <dd className="text-petroleum-700 min-w-0 text-sm break-words whitespace-pre-line md:text-right">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        ))}

        <div className="border-sand-100 flex items-baseline justify-between border-t pt-4">
          <span className="text-petroleum-700 font-medium">{t("total")}</span>
          <span className="font-display text-petroleum-700 text-xl">
            {item.priceText}
          </span>
        </div>
      </div>

      <div className="flex flex-col gap-4 rounded-2xl bg-white p-6">
        {expiry && (
          <p className="text-petroleum-500 text-sm leading-relaxed">
            {t("expiry", { months: expiry.months, date: expiry.date })}
          </p>
        )}
        <Checkbox
          id={CONSENT_ID}
          name="consent"
          checked={consent}
          onChange={(e) => onConsent(e.target.checked)}
          error={consentError ? t("errors.consent") : undefined}
          label={
            <span className="text-petroleum-400 text-sm">
              {t("consent.prefix")}{" "}
              <NextLink
                href={legalHref(locale, "/terms")}
                className="text-petroleum-500 hover:text-petroleum-700 underline underline-offset-2 transition-colors"
                target="_blank"
              >
                {t("consent.terms")}
              </NextLink>{" "}
              {t("consent.and")}{" "}
              <NextLink
                href={legalHref(locale, "/privacy")}
                className="text-petroleum-500 hover:text-petroleum-700 underline underline-offset-2 transition-colors"
                target="_blank"
              >
                {t("consent.privacy")}
              </NextLink>
              .
            </span>
          }
        />
      </div>
    </div>
  );
}
