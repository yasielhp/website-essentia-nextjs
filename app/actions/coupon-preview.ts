"use server";

import {
  previewCouponCore,
  type PreviewCouponResult,
} from "@/lib/coupons/preview";
import { readVisitor } from "@/lib/bookings/visitor";

/**
 * The payment step asks whether a coupon works for this booking.
 *
 * Public on purpose, like the booking form: a guest has no session. It takes
 * the step's input as `unknown` and hands it to `previewCouponCore`
 * (`app/lib/coupons/preview.ts`), which checks it against a strict schema,
 * keeps two brakes per caller, honours a booking id only for the browser that
 * holds its claim, answers within a deadline of its own and says only what the
 * public may hear. The door passes the visitor (her address for the brakes,
 * her claims for the booking id) and NOTHING else: the deadline and the
 * stand-ins of the core are not arguments of an action, because every
 * argument of an action comes from the browser.
 *
 * No `try` here: the core never throws, and `readVisitor` catches its own
 * failures (outside a request it is simply nobody). A rejected call can then
 * only be a transport failure, which the step already treats as "could not
 * check".
 */

// react-doctor-disable-next-line react-doctor/server-auth-actions
export async function previewCoupon(
  input: unknown,
): Promise<PreviewCouponResult> {
  return previewCouponCore(input, { visitor: await readVisitor() });
}
