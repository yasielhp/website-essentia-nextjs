"use client";

import { useTranslations } from "next-intl";
import { EmailInput } from "@/components/ui/email-input";
import {
  Field,
  inputClass,
  inputErr,
  inputOk,
} from "@/components/sections/booking/steps/field";
import {
  GIFT_DELIVERY_MAX_MONTHS,
  GIFT_MESSAGE_MAX,
  GIFT_NAME_MAX,
} from "@/lib/gifts/schema";
import {
  fieldId,
  type GiftErrorKey,
  type GiftField,
  type GiftFormErrors,
  type GiftFormValues,
} from "./form-model";

/**
 * The personalisation fields: who gives, who receives, the dedication, where
 * and when the card is sent. Controlled by the studio, which holds the state
 * (the preview beside it is drawn from the same values) and does the judging:
 * this draws what it is told, so each error is the page's own sentence (a key
 * of `gifts.form.errors`), never the schema's.
 *
 * Nothing here is stored: no `localStorage`, no cookie, no log. The recipient's
 * name and address are somebody else's, and they live in this component's
 * state until the buyer pays or leaves.
 */
export function GiftForm({
  values,
  errors,
  bounds,
  deliveryTime,
  onChange,
}: {
  values: GiftFormValues;
  errors: GiftFormErrors;
  /** The earliest and latest day a card can be scheduled for (`YYYY-MM-DD`). */
  bounds: { min: string; max: string };
  /** The hour a scheduled card goes out from, written (`08:00`). */
  deliveryTime: string;
  onChange: <K extends keyof GiftFormValues>(
    field: K,
    value: GiftFormValues[K],
  ) => void;
}) {
  const t = useTranslations("gifts.form");

  const error = (field: GiftField): string | undefined => {
    const key: GiftErrorKey | undefined = errors[field];
    // `months` is what the date's sentence names; the others ignore it.
    return key
      ? t(`errors.${key}`, { months: GIFT_DELIVERY_MAX_MONTHS })
      : undefined;
  };
  const cls = (field: GiftField) =>
    `${inputClass} ${errors[field] ? inputErr : inputOk}`;

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <Field
          label={t("fields.senderName")}
          id={fieldId("senderName")}
          required
          error={error("senderName")}
        >
          <input
            id={fieldId("senderName")}
            type="text"
            autoComplete="name"
            maxLength={GIFT_NAME_MAX}
            value={values.senderName}
            onChange={(e) => onChange("senderName", e.target.value)}
            className={cls("senderName")}
          />
        </Field>
        <Field
          label={t("fields.senderEmail")}
          id={fieldId("senderEmail")}
          required
          error={error("senderEmail")}
        >
          <EmailInput
            id={fieldId("senderEmail")}
            maxLength={160}
            value={values.senderEmail}
            onChange={(value) => onChange("senderEmail", value)}
            hasError={!!errors.senderEmail}
            className={cls("senderEmail")}
          />
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <Field
          label={t("fields.recipientName")}
          id={fieldId("recipientName")}
          required
          error={error("recipientName")}
        >
          <input
            id={fieldId("recipientName")}
            type="text"
            autoComplete="off"
            maxLength={GIFT_NAME_MAX}
            value={values.recipientName}
            onChange={(e) => onChange("recipientName", e.target.value)}
            className={cls("recipientName")}
          />
        </Field>
        <Field
          label={t("fields.recipientEmail")}
          id={fieldId("recipientEmail")}
          required
          error={error("recipientEmail")}
        >
          <EmailInput
            id={fieldId("recipientEmail")}
            autoComplete="off"
            maxLength={160}
            value={values.recipientEmail}
            onChange={(value) => onChange("recipientEmail", value)}
            hasError={!!errors.recipientEmail}
            className={cls("recipientEmail")}
          />
        </Field>
      </div>

      <Field
        label={t("fields.message")}
        id={fieldId("message")}
        error={error("message")}
      >
        <textarea
          id={fieldId("message")}
          rows={4}
          maxLength={GIFT_MESSAGE_MAX}
          value={values.message}
          onChange={(e) => onChange("message", e.target.value)}
          className={`${cls("message")} resize-y`}
        />
      </Field>
      <p className="text-petroleum-400 -mt-3 text-right text-xs">
        {t("fields.messageCount", {
          count: values.message.length,
          max: GIFT_MESSAGE_MAX,
        })}
      </p>

      <fieldset className="flex flex-col gap-3">
        <legend className="text-petroleum-500 mb-1 text-sm font-medium">
          {t("fields.delivery")}
        </legend>
        {(["now", "date"] as const).map((option) => (
          <label
            key={option}
            className="text-petroleum-700 flex cursor-pointer items-center gap-3 text-sm"
          >
            <input
              type="radio"
              name="gift-delivery"
              value={option}
              checked={values.delivery === option}
              onChange={() => onChange("delivery", option)}
              className="accent-petroleum-700 size-4"
            />
            {t(option === "now" ? "fields.deliveryNow" : "fields.deliveryDate")}
          </label>
        ))}
        {values.delivery === "date" && (
          <div className="flex flex-col gap-2 sm:max-w-xs">
            <Field
              label={t("fields.deliverOn")}
              id={fieldId("deliverOn")}
              required
              error={error("deliverOn")}
            >
              <input
                id={fieldId("deliverOn")}
                type="date"
                min={bounds.min}
                max={bounds.max}
                value={values.deliverOn}
                onChange={(e) => onChange("deliverOn", e.target.value)}
                className={cls("deliverOn")}
              />
            </Field>
            <p className="text-petroleum-400 text-xs">
              {t("deliveryHint", {
                time: deliveryTime,
                months: GIFT_DELIVERY_MAX_MONTHS,
              })}
            </p>
          </div>
        )}
      </fieldset>
    </div>
  );
}
