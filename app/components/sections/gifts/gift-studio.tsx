"use client";

import { useEffect, useState } from "react";
import NextLink from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { legalHref } from "@/lib/legal-href";
import { Button } from "@components/ui/button";
import { Checkbox } from "@components/ui/input";
import {
  PaymentOverlay,
  type RedsysFormData,
} from "@/components/sections/booking/steps/payment-overlay";
import type { GiftCatalogItem } from "./catalog-model";
import { startGiftCheckout, type GiftCheckoutError } from "./checkout";
import {
  EMPTY_GIFT_FORM,
  fieldId,
  firstInvalidField,
  validateGiftForm,
  type GiftFormErrors,
  type GiftFormValues,
} from "./form-model";
import { GiftCardFace } from "./gift-card-face";
import { GiftCatalog } from "./gift-catalog";
import { GiftForm } from "./gift-form";
import { giftsHref } from "./gift-links";

/** The id the terms checkbox answers to, for the focus after a refusal. */
const CONSENT_ID = "gift-consent";

export type GiftStudioProps = {
  /** What can be given, ready to draw (see `toCatalogItems`). */
  items: GiftCatalogItem[];
  /** The treatment `?tier=` chose, already checked against `items`. */
  initialTierId: string | null;
  /**
   * How long a card lasts and the last day it could be redeemed if bought
   * today, both worked out on the server from the one constant that holds the
   * validity (`GIFT_VALID_MONTHS`) and written there: null says nothing.
   */
  expiry: { months: number; date: string } | null;
  /** The earliest and latest day a card can be scheduled for. */
  bounds: { min: string; max: string };
  /** The hour a scheduled card goes out from, written (`08:00`). */
  deliveryTime: string;
};

/**
 * The catalogue, the personalisation form, the live preview and the payment:
 * everything of the page that moves, in one place because they share the
 * chosen treatment and what has been typed.
 *
 * Nothing the buyer types is stored (no storage, no cookie) or logged; it is
 * sent once, to the checkout, when she pays. The price shown is the one the
 * catalogue read on the server; the checkout works out its own from the
 * treatment's id and ignores any figure from here.
 */
export function GiftStudio({
  items,
  initialTierId,
  expiry,
  bounds,
  deliveryTime,
}: GiftStudioProps) {
  const t = useTranslations("gifts");
  const locale = useLocale() === "es" ? "es" : "en";

  const [tierId, setTierId] = useState<string | null>(initialTierId);
  const [values, setValues] = useState<GiftFormValues>(EMPTY_GIFT_FORM);
  const [errors, setErrors] = useState<GiftFormErrors>({});
  const [consent, setConsent] = useState(false);
  const [consentError, setConsentError] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState<GiftCheckoutError | null>(
    null,
  );
  const [redsysForm, setRedsysForm] = useState<RedsysFormData | null>(null);

  const item = items.find((candidate) => candidate.tierId === tierId) ?? null;

  // Arriving from a treatment's own button, the card is already chosen: take
  // the buyer to its form instead of leaving her at the top of the page.
  useEffect(() => {
    if (initialTierId) scrollToForm();
  }, [initialTierId]);

  function change<K extends keyof GiftFormValues>(
    field: K,
    value: GiftFormValues[K],
  ) {
    setValues((current) => ({ ...current, [field]: value }));
    // What she is correcting stops being marked the moment she touches it.
    setErrors((current) => ({ ...current, [field]: undefined }));
  }

  function choose(id: string) {
    setTierId(id);
    setErrors((current) => ({ ...current, tierId: undefined }));
    setCheckoutError(null);
    // Same page, new treatment: the address follows without a reload.
    window.history.replaceState(null, "", giftsHref(locale, id));
    scrollToForm();
  }

  async function pay() {
    const verdict = validateGiftForm(
      values,
      tierId,
      locale,
      item?.priceCents ?? null,
    );
    setErrors(verdict.ok ? {} : verdict.errors);
    setConsentError(!consent);
    setCheckoutError(null);
    if (!verdict.ok || !consent) {
      const field = verdict.ok ? null : firstInvalidField(verdict.errors);
      focusById(field ? fieldId(field) : CONSENT_ID);
      return;
    }

    setSubmitting(true);
    const result = await startGiftCheckout(verdict.payload);
    if (result.ok) {
      setRedsysForm(result.form);
      return;
    }
    setCheckoutError(result.error);
    setSubmitting(false);
  }

  if (items.length === 0) {
    return (
      <section className="bg-sand-100">
        <p
          role="status"
          className="text-petroleum-500 mx-auto max-w-2xl px-5 py-20 text-center"
        >
          {t("catalog.empty")}
        </p>
      </section>
    );
  }

  return (
    <>
      <section id="gift-catalog" className="bg-sand-100 scroll-mt-20">
        <div className="mx-auto max-w-5xl px-5 py-16 md:py-20">
          <h2 className="font-display text-petroleum-700 mb-10 text-center text-3xl md:text-4xl">
            {t("catalog.heading")}
          </h2>
          <GiftCatalog items={items} chosenId={tierId} onChoose={choose} />
        </div>
      </section>

      <section id="gift-form" className="bg-sand-50 scroll-mt-20">
        <div className="mx-auto max-w-5xl px-5 py-16 md:py-20">
          <h2 className="font-display text-petroleum-700 mb-10 text-center text-3xl md:text-4xl">
            {t("form.heading")}
          </h2>

          {!item ? (
            <p
              role="status"
              className="text-petroleum-500 text-center text-balance"
            >
              {t("form.chooseFirst")}
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-12 lg:grid-cols-2">
              <div className="flex flex-col gap-8">
                <GiftForm
                  values={values}
                  errors={errors}
                  bounds={bounds}
                  deliveryTime={deliveryTime}
                  onChange={change}
                />

                <div className="border-sand-200 flex flex-col gap-4 border-t pt-6">
                  <div className="flex items-baseline justify-between">
                    <span className="text-petroleum-700 font-medium">
                      {t("form.total")}
                    </span>
                    <span className="font-display text-petroleum-700 text-2xl">
                      {item.priceText}
                    </span>
                  </div>
                  {expiry && (
                    <p className="text-petroleum-400 text-sm">
                      {t("form.expiry", {
                        months: expiry.months,
                        date: expiry.date,
                      })}
                    </p>
                  )}
                  {/* The recipient's data comes from another person: say what
                      it is for, where it is entered. */}
                  <p className="text-petroleum-400 text-sm">
                    {t("form.dataNote")}
                  </p>
                  <Checkbox
                    id={CONSENT_ID}
                    name="consent"
                    checked={consent}
                    onChange={(e) => {
                      setConsent(e.target.checked);
                      setConsentError(false);
                    }}
                    error={consentError ? t("form.errors.consent") : undefined}
                    label={
                      <span className="text-petroleum-400 text-sm">
                        {t("form.consent.prefix")}{" "}
                        <NextLink
                          href={legalHref(locale, "/terms")}
                          className="text-petroleum-500 hover:text-petroleum-700 underline underline-offset-2 transition-colors"
                          target="_blank"
                        >
                          {t("form.consent.terms")}
                        </NextLink>{" "}
                        {t("form.consent.and")}{" "}
                        <NextLink
                          href={legalHref(locale, "/privacy")}
                          className="text-petroleum-500 hover:text-petroleum-700 underline underline-offset-2 transition-colors"
                          target="_blank"
                        >
                          {t("form.consent.privacy")}
                        </NextLink>
                        .
                      </span>
                    }
                  />
                  {checkoutError && (
                    <p
                      role="alert"
                      className="rounded-xl bg-red-100 px-4 py-3 text-sm text-red-600"
                    >
                      {t(`form.checkoutErrors.${checkoutError}`)}
                    </p>
                  )}
                  <Button
                    variant="solid"
                    size="lg"
                    disabled={submitting}
                    onClick={() => void pay()}
                    className="w-full"
                  >
                    {submitting
                      ? t("form.paying")
                      : t("form.pay", { price: item.priceText })}
                  </Button>
                </div>
              </div>

              <div className="lg:sticky lg:top-28 lg:self-start">
                <p className="text-petroleum-400 mb-4 text-center text-xs tracking-[0.2em] uppercase">
                  {t("form.previewLabel")}
                </p>
                <GiftCardFace
                  item={item}
                  senderName={values.senderName}
                  recipientName={values.recipientName}
                  message={values.message}
                />
              </div>
            </div>
          )}
        </div>
      </section>

      {redsysForm && (
        <PaymentOverlay
          formData={redsysForm}
          onClose={() => {
            setRedsysForm(null);
            setSubmitting(false);
          }}
        />
      )}
    </>
  );
}

/** Smoothly, unless the visitor asked the browser for less movement. */
function scrollToForm() {
  const reduced = window.matchMedia?.(
    "(prefers-reduced-motion: reduce)",
  )?.matches;
  document
    .getElementById("gift-form")
    ?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
}

function focusById(id: string) {
  document.getElementById(id)?.focus();
}
