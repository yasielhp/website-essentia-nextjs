"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { StepNavigation } from "@components/ui/step-navigation";
import {
  PaymentOverlay,
  type RedsysFormData,
} from "@/components/sections/booking/steps/payment-overlay";
import { StepIndicator } from "@/components/sections/booking/steps/step-indicator";
import type { GiftCatalogItem } from "./catalog-model";
import { startGiftCheckout, type GiftCheckoutError } from "./checkout";
import {
  EMPTY_GIFT_FORM,
  errorsOfStep,
  fieldId,
  firstInvalidField,
  GIFT_STEPS,
  stepOfField,
  validateGiftForm,
  type GiftFormErrors,
  type GiftFormValues,
} from "./form-model";
import { GiftCardFace } from "./gift-card-face";
import { GiftCatalog } from "./gift-catalog";
import { CONSENT_ID, GiftConfirm } from "./gift-confirm";
import { GiftCardFields, GiftDeliveryFields } from "./gift-form";
import { giftsHref } from "./gift-links";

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
 * Giving a treatment, one step at a time, the way a booking is made (the
 * owner's, 2026-12-25): choose it, write the card, say where and when it goes,
 * read it all once and pay. The indicator and the back-and-next buttons are
 * the booking's own.
 *
 * Arriving from a treatment's own button (`?tier=`) the first step is already
 * answered, so it opens on the second; "back" reopens it. Choosing a card goes
 * on by itself: the button on it says what it does, and with a dozen cards the
 * "next" button is a long way down.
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
  const tNav = useTranslations("booking.nav");
  const locale = useLocale() === "es" ? "es" : "en";

  const [tierId, setTierId] = useState<string | null>(initialTierId);
  const item = items.find((candidate) => candidate.tierId === tierId) ?? null;
  const [step, setStep] = useState(item ? 1 : 0);
  const [values, setValues] = useState<GiftFormValues>(EMPTY_GIFT_FORM);
  const [errors, setErrors] = useState<GiftFormErrors>({});
  const [consent, setConsent] = useState(false);
  const [consentError, setConsentError] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState<GiftCheckoutError | null>(
    null,
  );
  const [redsysForm, setRedsysForm] = useState<RedsysFormData | null>(null);

  const stepId = GIFT_STEPS[step]!;
  const steps = GIFT_STEPS.map((id) => ({ id, label: t(`steps.${id}`) }));
  const nextLabel = steps[step + 1]?.label;

  // A new step starts at its top: the one before may have been much longer.
  // The focus goes with it, to the step's heading, or to the field that sent
  // her back. Not on the first render: nobody has moved yet.
  const topRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const drawnStep = useRef(step);
  const focusOwed = useRef<string | null>(null);
  useEffect(() => {
    if (drawnStep.current === step) return;
    drawnStep.current = step;
    const owed = focusOwed.current;
    focusOwed.current = null;
    if (owed) {
      document.getElementById(owed)?.focus();
      return;
    }
    const reduced = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    )?.matches;
    topRef.current?.scrollIntoView({
      behavior: reduced ? "auto" : "smooth",
      block: "start",
    });
    headingRef.current?.focus({ preventScroll: true });
  }, [step]);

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
    setStep(1);
  }

  const judge = () =>
    validateGiftForm(values, tierId, locale, item?.priceCents ?? null);

  function next() {
    const verdict = judge();
    // Only this step's: she has not been asked for the rest yet.
    const found = verdict.ok ? {} : errorsOfStep(verdict.errors, stepId);
    setErrors(found);
    const field = firstInvalidField(found);
    if (field) {
      document.getElementById(fieldId(field))?.focus();
      return;
    }
    setStep(step + 1);
  }

  function back() {
    setCheckoutError(null);
    setStep(step - 1);
  }

  async function pay() {
    const verdict = judge();
    setCheckoutError(null);
    if (!verdict.ok) {
      // Every step was judged on the way here, so this is rare (the page left
      // open past midnight, and the day chosen is gone): back to that field.
      setErrors(verdict.errors);
      const field = firstInvalidField(verdict.errors);
      if (field) {
        focusOwed.current = fieldId(field);
        setStep(stepOfField(field));
      }
      return;
    }
    if (!consent) {
      setConsentError(true);
      document.getElementById(CONSENT_ID)?.focus();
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
      <p
        role="status"
        className="bg-sand-100 text-petroleum-600 rounded-xl px-4 py-3 text-sm"
      >
        {t("catalog.empty")}
      </p>
    );
  }

  return (
    <div ref={topRef} className="flex scroll-mt-28 flex-col gap-6">
      <StepIndicator current={step} steps={steps} />

      <div key={stepId} className="animate-fade-in-up flex flex-col gap-6">
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="font-display text-petroleum-700 text-2xl outline-none md:text-3xl"
        >
          {t(`headings.${stepId}`)}
        </h2>

        {stepId === "treatment" && (
          <GiftCatalog items={items} chosenId={tierId} onChoose={choose} />
        )}

        {stepId === "card" && item && (
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-2">
            <GiftCardFields values={values} errors={errors} onChange={change} />
            <div>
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

        {stepId === "delivery" && (
          <GiftDeliveryFields
            values={values}
            errors={errors}
            bounds={bounds}
            deliveryTime={deliveryTime}
            onChange={change}
          />
        )}

        {stepId === "confirm" && item && (
          <GiftConfirm
            item={item}
            values={values}
            expiry={expiry}
            deliveryTime={deliveryTime}
            consent={consent}
            consentError={consentError}
            onConsent={(accepted) => {
              setConsent(accepted);
              setConsentError(false);
            }}
          />
        )}
      </div>

      {checkoutError && stepId === "confirm" && (
        <p
          role="alert"
          className="rounded-xl bg-red-100 px-4 py-3 text-sm text-red-600"
        >
          {t(`form.checkoutErrors.${checkoutError}`)}
        </p>
      )}

      <StepNavigation
        step={step}
        isLastStep={step === GIFT_STEPS.length - 1}
        loading={submitting}
        checking={false}
        canProceed={item !== null}
        onBack={back}
        onNext={next}
        onConfirm={() => void pay()}
        labels={{
          back: tNav("back"),
          next: nextLabel
            ? tNav("nextWithLabel", { label: nextLabel })
            : tNav("nextStep"),
          checking: tNav("checking"),
          confirm: t("form.pay", { price: item?.priceText ?? "" }),
          confirming: t("form.paying"),
        }}
      />

      {redsysForm && (
        <PaymentOverlay
          formData={redsysForm}
          onClose={() => {
            setRedsysForm(null);
            setSubmitting(false);
          }}
        />
      )}
    </div>
  );
}
