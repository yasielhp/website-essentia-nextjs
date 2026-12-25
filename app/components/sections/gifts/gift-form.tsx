"use client";

import { useTranslations } from "next-intl";
import { EmailInput } from "@/components/ui/email-input";
import { OptionSelect } from "@/components/ui/option-select";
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
 * The fields of the two steps where something is typed: what the card says
 * (`GiftCardFields`) and where and when it goes (`GiftDeliveryFields`).
 * Controlled by the studio, which holds the state (the preview, a step of its
 * own further on, is drawn from the same values) and does the judging: these draw what
 * they are told, so each error is the page's own sentence (a key of
 * `gifts.form.errors`), never the schema's.
 *
 * Nothing here is stored: no `localStorage`, no cookie, no log. The recipient's
 * name and address are somebody else's, and they live in the studio's state
 * until the buyer pays or leaves.
 */
type FieldsProps = {
  values: GiftFormValues;
  errors: GiftFormErrors;
  onChange: <K extends keyof GiftFormValues>(
    field: K,
    value: GiftFormValues[K],
  ) => void;
};

/** The words of a field's error, and how its control looks with or without one. */
function useFieldState(errors: GiftFormErrors) {
  const t = useTranslations("gifts.form");
  return {
    error: (field: GiftField): string | undefined => {
      const key: GiftErrorKey | undefined = errors[field];
      // `months` is what the date's sentence names; the others ignore it.
      return key
        ? t(`errors.${key}`, { months: GIFT_DELIVERY_MAX_MONTHS })
        : undefined;
    },
    cls: (field: GiftField) =>
      `${inputClass} ${errors[field] ? inputErr : inputOk}`,
  };
}

/** Who gives, who receives and the dedication: everything written on the card. */
export function GiftCardFields({ values, errors, onChange }: FieldsProps) {
  const t = useTranslations("gifts.form");
  const { error, cls } = useFieldState(errors);

  return (
    <div className="flex flex-col gap-5">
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
    </div>
  );
}

/** The select of when it is sent: not a judged field, so no `fieldId` of its own. */
const DELIVERY_ID = "gift-delivery";

/** Where the card is sent and when, and where the buyer gets her receipt. */
export function GiftDeliveryFields({
  values,
  errors,
  bounds,
  deliveryTime,
  onChange,
}: FieldsProps & {
  /** The earliest and latest day a card can be scheduled for (`YYYY-MM-DD`). */
  bounds: { min: string; max: string };
  /** The hour a scheduled card goes out from, written (`08:00`). */
  deliveryTime: string;
}) {
  const t = useTranslations("gifts.form");
  const { error, cls } = useFieldState(errors);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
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
        {/* The recipient's data comes from another person: say what it is
            for, where it is entered. */}
        <p className="text-petroleum-400 text-xs">{t("dataNote")}</p>
      </div>

      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor={DELIVERY_ID}
            className="text-petroleum-500 text-sm font-medium"
          >
            {t("fields.delivery")}
          </label>
          <OptionSelect
            id={DELIVERY_ID}
            tone="sand"
            value={values.delivery}
            options={[
              { value: "now", label: t("fields.deliveryNow") },
              { value: "date", label: t("fields.deliveryDate") },
            ]}
            onChange={(value) => onChange("delivery", value)}
          />
        </div>
        {values.delivery === "date" && (
          <div className="flex flex-col gap-2">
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
      </div>

      <div className="border-sand-200 flex flex-col gap-2 border-t pt-6">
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
        <p className="text-petroleum-400 text-xs">{t("receiptNote")}</p>
      </div>
    </div>
  );
}
