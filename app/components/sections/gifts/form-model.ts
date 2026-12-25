import { giftPurchaseSchema } from "@/lib/gifts/schema";
import { isValidEmail } from "@/utils/email";

/**
 * The personalisation form as pure functions: what the buyer typed, what is
 * sent to the checkout, and which of her fields is wrong and why.
 *
 * The checkout's own schema (`giftPurchaseSchema`, strict) is the judge, and
 * the server judges again. What this adds is the words: the schema's messages
 * are never shown (they are not translated), so each failing field is mapped
 * to a KEY of the page's own copy (`gifts.form.errors.*`) from the field and
 * what is wrong with it, never from the schema's text. Pure and browser-safe.
 */

export type GiftFormValues = {
  senderName: string;
  senderEmail: string;
  recipientName: string;
  recipientEmail: string;
  message: string;
  /** `now`: right after the payment; `date`: on the day in `deliverOn`. */
  delivery: "now" | "date";
  /** A `YYYY-MM-DD` day; read only when `delivery` is `date`. */
  deliverOn: string;
};

export const EMPTY_GIFT_FORM: GiftFormValues = {
  senderName: "",
  senderEmail: "",
  recipientName: "",
  recipientEmail: "",
  message: "",
  delivery: "now",
  deliverOn: "",
};

/** Exactly the keys the checkout takes: any other one refuses the call. */
export type GiftPayload = {
  tierId: string;
  senderName: string;
  senderEmail: string;
  recipientName: string;
  recipientEmail: string;
  message?: string;
  deliverOn: string | null;
  locale: "es" | "en";
  /**
   * The price the buyer was shown, in whole cents. The checkout charges the
   * treatment's price of the moment and refuses when it is not this one.
   */
  expectedPriceCents: number;
};

/** The fields an error can sit on, in the order the steps draw them. */
export const GIFT_FIELDS = [
  "tierId",
  "senderName",
  "recipientName",
  "message",
  "recipientEmail",
  "deliverOn",
  "senderEmail",
] as const;

export type GiftField = (typeof GIFT_FIELDS)[number];

/** What is wrong with a field: each is a key of `gifts.form.errors`. */
export type GiftErrorKey =
  | "required"
  | "emailInvalid"
  | "tooLong"
  | "invalidText"
  | "dateInvalid"
  | "chooseTreatment";

export type GiftFormErrors = Partial<Record<GiftField, GiftErrorKey>>;

/**
 * What the checkout is sent. Every string is trimmed, an empty dedication is
 * left out (not sent as an empty string), and the delivery day is null for
 * "right after the payment".
 */
export function buildGiftPayload(
  values: GiftFormValues,
  tierId: string,
  locale: "es" | "en",
  priceCents: number,
): GiftPayload {
  const message = values.message.trim();
  return {
    tierId,
    senderName: values.senderName.trim(),
    senderEmail: values.senderEmail.trim(),
    recipientName: values.recipientName.trim(),
    recipientEmail: values.recipientEmail.trim(),
    ...(message ? { message } : {}),
    deliverOn: values.delivery === "date" ? values.deliverOn.trim() : null,
    locale,
    expectedPriceCents: priceCents,
  };
}

type Issue = { code: string; message?: string; path: PropertyKey[] };

/**
 * Whether an issue says the text is too long. The contract's schema words it as
 * the message `tooLong` of a refinement (code `custom`); a plain `max()` would
 * be `too_big`. Both are the same problem to the person typing.
 */
function isTooLong(issue: { code: string; message?: string }): boolean {
  return issue.code === "too_big" || issue.message === "tooLong";
}

/** The words a failing field needs, from the field and what is wrong. */
function errorKeyFor(
  field: GiftField,
  value: string,
  issue: { code: string; message?: string },
): GiftErrorKey {
  if (field === "tierId") return "chooseTreatment";
  if (field === "message") return isTooLong(issue) ? "tooLong" : "invalidText";
  if (value.trim() === "" && field !== "deliverOn") return "required";
  if (field === "deliverOn") {
    return value.trim() === "" ? "required" : "dateInvalid";
  }
  if (isTooLong(issue)) return "tooLong";
  return field === "senderEmail" || field === "recipientEmail"
    ? "emailInvalid"
    : "invalidText";
}

/**
 * Judges the form. On success, the payload to send; on failure, one error key
 * per field that is wrong. The things that are plainly missing are found here
 * (an empty name, a missing address, a date left empty), so they read the same
 * whatever the schema thinks of an empty string; everything else is the
 * schema's call.
 */
export function validateGiftForm(
  values: GiftFormValues,
  tierId: string | null,
  locale: "es" | "en",
  /** The chosen treatment's price as the page showed it, in cents. */
  priceCents: number | null,
): { ok: true; payload: GiftPayload } | { ok: false; errors: GiftFormErrors } {
  const errors: GiftFormErrors = {};
  const typed: Record<GiftField, string> = {
    tierId: tierId ?? "",
    senderName: values.senderName,
    senderEmail: values.senderEmail,
    recipientName: values.recipientName,
    recipientEmail: values.recipientEmail,
    message: values.message,
    deliverOn: values.deliverOn,
  };

  if (!tierId) errors.tierId = "chooseTreatment";
  for (const field of [
    "senderName",
    "senderEmail",
    "recipientName",
    "recipientEmail",
  ] as const) {
    if (typed[field].trim() === "") errors[field] = "required";
  }
  for (const field of ["senderEmail", "recipientEmail"] as const) {
    const value = typed[field].trim();
    if (!errors[field] && !isValidEmail(value)) errors[field] = "emailInvalid";
  }
  if (values.delivery === "date" && values.deliverOn.trim() === "") {
    errors.deliverOn = "required";
  }

  // With no treatment the price is meaningless: the missing treatment is the
  // error the buyer reads, and the price's own issue is not a field of hers.
  const payload = buildGiftPayload(
    values,
    tierId ?? "",
    locale,
    priceCents ?? 0,
  );
  const parsed = giftPurchaseSchema.safeParse(payload);
  if (!parsed.success) {
    for (const issue of parsed.error.issues as Issue[]) {
      const field = issue.path[0];
      if (
        typeof field !== "string" ||
        !(GIFT_FIELDS as readonly string[]).includes(field)
      ) {
        continue;
      }
      const known = field as GiftField;
      if (errors[known]) continue;
      errors[known] = errorKeyFor(known, typed[known], issue);
    }
  }

  return Object.keys(errors).length > 0
    ? { ok: false, errors }
    : { ok: true, payload };
}

/** The first field with an error, in the order the steps draw them. */
export function firstInvalidField(errors: GiftFormErrors): GiftField | null {
  return GIFT_FIELDS.find((field) => errors[field]) ?? null;
}

/**
 * The steps of the page, in order: which treatment, what the card says, where
 * and when it goes, how it will look, and the payment. Each is a key of `gifts.steps`.
 */
export const GIFT_STEPS = [
  "treatment",
  "card",
  "delivery",
  "preview",
  "confirm",
] as const;

export type GiftStepId = (typeof GIFT_STEPS)[number];

/** The step that draws each field: where an error on it is put right. */
const STEP_OF_FIELD: Record<GiftField, GiftStepId> = {
  tierId: "treatment",
  senderName: "card",
  recipientName: "card",
  message: "card",
  recipientEmail: "delivery",
  deliverOn: "delivery",
  senderEmail: "delivery",
};

/** The position of the step a field is on. */
export function stepOfField(field: GiftField): number {
  return GIFT_STEPS.indexOf(STEP_OF_FIELD[field]);
}

/**
 * The errors of one step alone: going on from it is not refused for a field
 * the buyer has not reached yet.
 */
export function errorsOfStep(
  errors: GiftFormErrors,
  step: GiftStepId,
): GiftFormErrors {
  return Object.fromEntries(
    Object.entries(errors).filter(
      ([field, key]) => key && STEP_OF_FIELD[field as GiftField] === step,
    ),
  );
}

/** The element id of a field's control, for the label and for the focus. */
export function fieldId(field: GiftField): string {
  return `gift-${field}`;
}
