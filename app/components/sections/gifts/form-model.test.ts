import { describe, expect, test } from "bun:test";
import { deliverOnBounds, GIFT_MESSAGE_MAX } from "@/lib/gifts/schema";
import {
  buildGiftPayload,
  EMPTY_GIFT_FORM,
  fieldId,
  errorsOfStep,
  firstInvalidField,
  GIFT_FIELDS,
  GIFT_STEPS,
  stepOfField,
  validateGiftForm,
  type GiftFormValues,
} from "./form-model";

const TIER = "5b0a6a0e-3f3b-4c53-8f4e-0c7f0a1d2b3c";
const PRICE = 7000;

const FILLED: GiftFormValues = {
  senderName: "  Ana ",
  senderEmail: " ana@example.com ",
  recipientName: "Luis",
  recipientEmail: "luis@example.com",
  message: "  Feliz cumpleaños  ",
  delivery: "now",
  deliverOn: "",
};

describe("buildGiftPayload", () => {
  test("sends exactly the contract's keys, trimmed", () => {
    expect(buildGiftPayload(FILLED, TIER, "es", PRICE)).toEqual({
      tierId: TIER,
      senderName: "Ana",
      senderEmail: "ana@example.com",
      recipientName: "Luis",
      recipientEmail: "luis@example.com",
      message: "Feliz cumpleaños",
      deliverOn: null,
      locale: "es",
      expectedPriceCents: PRICE,
    });
  });

  test("leaves an empty dedication out instead of sending an empty string", () => {
    const payload = buildGiftPayload(
      { ...FILLED, message: "  \n " },
      TIER,
      "en",
      PRICE,
    );
    expect("message" in payload).toBe(false);
    expect(Object.keys(payload).sort()).toEqual(
      [
        "deliverOn",
        "expectedPriceCents",
        "locale",
        "recipientEmail",
        "recipientName",
        "senderEmail",
        "senderName",
        "tierId",
      ].sort(),
    );
  });

  test("a scheduled card carries its day, an immediate one carries none", () => {
    const scheduled = {
      ...FILLED,
      delivery: "date" as const,
      deliverOn: " 2027-01-05 ",
    };
    expect(buildGiftPayload(scheduled, TIER, "es", PRICE).deliverOn).toBe(
      "2027-01-05",
    );
    // The day typed before switching back to "now" is not sent.
    expect(
      buildGiftPayload(
        { ...FILLED, deliverOn: "2027-01-05" },
        TIER,
        "es",
        PRICE,
      ).deliverOn,
    ).toBeNull();
  });
});

describe("validateGiftForm", () => {
  test("a complete form is the payload to send", () => {
    const result = validateGiftForm(FILLED, TIER, "es", PRICE);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.payload.senderName).toBe("Ana");
  });

  test("an empty form says what is missing, field by field", () => {
    const result = validateGiftForm(EMPTY_GIFT_FORM, null, "es", null);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual({
        tierId: "chooseTreatment",
        senderName: "required",
        senderEmail: "required",
        recipientName: "required",
        recipientEmail: "required",
      });
    }
  });

  test("the dedication is optional", () => {
    expect(
      validateGiftForm({ ...FILLED, message: "" }, TIER, "en", PRICE).ok,
    ).toBe(true);
  });

  test("a mistyped address is an address problem, never the schema's words", () => {
    const result = validateGiftForm(
      { ...FILLED, recipientEmail: "luis@" },
      TIER,
      "es",
      PRICE,
    );
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.errors).toEqual({ recipientEmail: "emailInvalid" });
  });

  test("text that is too long, or not plain, is told apart", () => {
    const long = validateGiftForm(
      { ...FILLED, message: "x".repeat(GIFT_MESSAGE_MAX + 1) },
      TIER,
      "es",
      PRICE,
    );
    expect(long.ok).toBe(false);
    if (!long.ok) expect(long.errors).toEqual({ message: "tooLong" });

    const markup = validateGiftForm(
      { ...FILLED, message: "hola <b>tú</b>" },
      TIER,
      "es",
      PRICE,
    );
    expect(markup.ok).toBe(false);
    if (!markup.ok) expect(markup.errors).toEqual({ message: "invalidText" });
  });

  test("a scheduled delivery needs a day inside the bounds", () => {
    const { min, max } = deliverOnBounds(new Date());
    const scheduled = (day: string): GiftFormValues => ({
      ...FILLED,
      delivery: "date",
      deliverOn: day,
    });

    expect(validateGiftForm(scheduled(min), TIER, "es", PRICE).ok).toBe(true);
    expect(validateGiftForm(scheduled(max), TIER, "es", PRICE).ok).toBe(true);

    const none = validateGiftForm(scheduled(""), TIER, "es", PRICE);
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.errors).toEqual({ deliverOn: "required" });

    const past = validateGiftForm(scheduled("2020-01-01"), TIER, "es", PRICE);
    expect(past.ok).toBe(false);
    if (!past.ok) expect(past.errors).toEqual({ deliverOn: "dateInvalid" });

    const far = validateGiftForm(scheduled("2999-01-01"), TIER, "es", PRICE);
    expect(far.ok).toBe(false);
    if (!far.ok) expect(far.errors).toEqual({ deliverOn: "dateInvalid" });
  });

  test("a day typed before choosing 'now' does not make an immediate card wrong", () => {
    expect(
      validateGiftForm(
        { ...FILLED, delivery: "now", deliverOn: "2020-01-01" },
        TIER,
        "es",
        PRICE,
      ).ok,
    ).toBe(true);
  });

  test("a treatment that is not a session type id is refused", () => {
    const result = validateGiftForm(FILLED, "not-an-id", "es", PRICE);
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.errors).toEqual({ tierId: "chooseTreatment" });
  });
});

describe("the form's order", () => {
  test("the first invalid field follows the order the form draws", () => {
    expect(firstInvalidField({})).toBeNull();
    expect(
      firstInvalidField({ senderEmail: "required", message: "tooLong" }),
    ).toBe("message");
    expect(
      firstInvalidField({ deliverOn: "required", tierId: "chooseTreatment" }),
    ).toBe("tierId");
  });

  test("the steps draw every field once, and in the order of the fields", () => {
    const at = GIFT_FIELDS.map(stepOfField);
    expect(at.every((step) => step > -1)).toBe(true);
    // So the first invalid field is always on the earliest step with one.
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // The last two only read (the card, then the payment): nothing is typed.
    expect(Math.max(...at)).toBe(GIFT_STEPS.length - 3);
  });

  test("a step is refused for its own fields, never for one further on", () => {
    const verdict = validateGiftForm(EMPTY_GIFT_FORM, TIER, "es", PRICE);
    if (verdict.ok) throw new Error("an empty form cannot pass");
    expect(errorsOfStep(verdict.errors, "treatment")).toEqual({});
    expect(errorsOfStep(verdict.errors, "card")).toEqual({
      senderName: "required",
      recipientName: "required",
    });
    expect(errorsOfStep(verdict.errors, "delivery")).toEqual({
      recipientEmail: "required",
      senderEmail: "required",
    });
    expect(errorsOfStep(verdict.errors, "confirm")).toEqual({});
    // Nothing is lost between them: a form no step refuses is a form that pays.
    const seen = GIFT_STEPS.flatMap((step) =>
      Object.keys(errorsOfStep(verdict.errors, step)),
    );
    expect(seen.sort()).toEqual(Object.keys(verdict.errors).sort());
  });

  test("a field put right (its error undefined) does not hold the step", () => {
    expect(errorsOfStep({ senderName: undefined }, "card")).toEqual({});
  });

  test("every field has its own element id", () => {
    const ids = GIFT_FIELDS.map(fieldId);
    expect(new Set(ids).size).toBe(GIFT_FIELDS.length);
    expect(ids.every((id) => id.startsWith("gift-"))).toBe(true);
  });
});
