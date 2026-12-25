"use server";

import {
  checkGiftCardCore,
  redeemGiftCardOnlineCore,
  type GiftCheckReply,
  type GiftRedeemReply,
} from "@/lib/gifts/online";
import { readVisitor } from "@/lib/bookings/visitor";

/**
 * The payment step of the website's booking form, with a gift card in hand:
 * whether its code works for this treatment, and paying the booking with it.
 * Public like the form (a guest has no session); the rules, the brake and the
 * claim on the booking are in `app/lib/gifts/online.ts`, and the door passes
 * the visitor and nothing else.
 */

// react-doctor-disable-next-line react-doctor/server-auth-actions
export async function checkGiftCard(input: unknown): Promise<GiftCheckReply> {
  return checkGiftCardCore(input, { visitor: await readVisitor() });
}

// react-doctor-disable-next-line react-doctor/server-auth-actions
export async function payBookingWithGiftCard(
  input: unknown,
): Promise<GiftRedeemReply> {
  return redeemGiftCardOnlineCore(input, { visitor: await readVisitor() });
}
