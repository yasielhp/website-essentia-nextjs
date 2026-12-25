import { z } from "zod";
import { giftPurchaseSchema } from "@/lib/gifts/schema";
import { DESK_METHODS } from "@/lib/payments/methods";

/**
 * What the team sends to create a gift card at the desk (somebody buys it at
 * the centre and pays there): the fields of a purchase on the website, judged
 * by the very same rules and just as STRICT, plus how she paid and the id of
 * this request. Still no price: the server reads it for `tierId`, and
 * `expectedPriceCents` is only compared with that one.
 *
 * Pure and browser-safe (the dashboard's form imports it).
 */

/** How it was paid at the centre: the ways a voucher sale records, `free` too. */
export const GIFT_DESK_METHODS = DESK_METHODS;

export type GiftDeskMethod = (typeof GIFT_DESK_METHODS)[number];

export const giftDeskSchema = giftPurchaseSchema.extend({
  /**
   * A uuid the form draws once for this sale and sends again on a retry: it
   * becomes the card's id, so one sale never makes two cards.
   */
  requestId: z.guid(),
  paidMethod: z.enum(GIFT_DESK_METHODS),
});

export type GiftDeskInput = z.output<typeof giftDeskSchema>;
