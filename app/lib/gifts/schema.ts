import { z } from "zod";
import { codePointLength, isPlainText } from "@/lib/promo/schema";
import { addMonthsToDay, canaryToday } from "@/lib/gifts/rules";

/**
 * What a gift purchase is made of, as the form sends it and the server judges
 * it again (`POST /api/checkout/gift-session`). STRICT: any other key refuses
 * the whole call, so nothing the browser invents (a price, a status, a code)
 * can ride along. The price charged is never in it: the server reads it from
 * `service_tiers` for `tierId`. What the body carries is the price the buyer
 * SAW (`expectedPriceCents`), only to be compared with that one, never used.
 *
 * Pure and browser-safe (the form imports it for its own validation): no
 * database, no server module. Not a `"use server"` module.
 *
 * PLAIN TEXT: the names and the dedication go into an email and onto a card,
 * so what could be markup (`<`, `>`), every control character (a line break
 * included: the dedication is one paragraph), invisible format characters and
 * lone surrogates are REFUSED, never cleaned up into something else (the same
 * rule as the welcome window's texts).
 */

export const GIFT_NAME_MAX = 80;
export const GIFT_MESSAGE_MAX = 500;
export const GIFT_EMAIL_MAX = 254;

/**
 * How far ahead a delivery may be set, in months from the purchase day
 * (Canary): one (owner's decision of 2026-12-29, three before, when the card
 * lasted twelve months). Inside the card's
 * validity (`GIFT_VALID_MONTHS`, counted from the payment), so a card is never
 * scheduled for a day it no longer works; a test holds the two apart. The
 * gifts page's hint and its error say this figure, and so do the Terms (3.6).
 */
export const GIFT_DELIVERY_MAX_MONTHS = 1;

/**
 * The first and last Canary day a delivery may be set for: from today to
 * `GIFT_DELIVERY_MAX_MONTHS` ahead, on the calendar (the 31st becomes the
 * month's last day), `YYYY-MM-DD`, both inclusive.
 */
export function deliverOnBounds(now: Date = new Date()): {
  min: string;
  max: string;
} {
  const min = canaryToday(now);
  return { min, max: addMonthsToDay(min, GIFT_DELIVERY_MAX_MONTHS) };
}

/** A day of the calendar, `YYYY-MM-DD`: 2099-02-31 is not one. */
function isCalendarDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

const plainName = z
  .string()
  .trim()
  .min(1)
  .refine((text) => codePointLength(text) <= GIFT_NAME_MAX, "tooLong")
  .refine(isPlainText, "plainTextOnly");

/**
 * An e-mail address as a gift takes it (the buyer's, the recipient's): trimmed,
 * a valid address, at most `GIFT_EMAIL_MAX`. The team's correction of a
 * recipient's address (`admin.ts`) judges with this same rule.
 */
export const giftAddressSchema = z
  .string()
  .trim()
  .pipe(z.email().max(GIFT_EMAIL_MAX));
const address = giftAddressSchema;

export const giftPurchaseSchema = z.strictObject({
  tierId: z.guid(),
  senderName: plainName,
  senderEmail: address,
  recipientName: plainName,
  recipientEmail: address,
  /** The dedication. Empty or absent is none. */
  message: z
    .string()
    .trim()
    .refine((text) => codePointLength(text) <= GIFT_MESSAGE_MAX, "tooLong")
    .refine(isPlainText, "plainTextOnly")
    .optional(),
  /** The Canary day to deliver the card; null is right after payment. */
  deliverOn: z
    .string()
    .nullable()
    .superRefine((value, ctx) => {
      if (value === null) return;
      if (!isCalendarDay(value)) {
        ctx.addIssue({ code: "custom", message: "invalidDay" });
        return;
      }
      const { min, max } = deliverOnBounds();
      if (value < min) ctx.addIssue({ code: "custom", message: "tooEarly" });
      else if (value > max)
        ctx.addIssue({ code: "custom", message: "tooLate" });
    }),
  locale: z.enum(["es", "en"]),
  /**
   * The price the buyer was shown, in whole cents. REQUIRED: the only caller
   * is the gifts page, and a missing figure must never read as "no check".
   * The checkout charges the treatment's price of the moment and refuses the
   * order (409 `price_changed`) when it is not this one.
   */
  expectedPriceCents: z.int().positive(),
});

export type GiftPurchaseInput = z.output<typeof giftPurchaseSchema>;
