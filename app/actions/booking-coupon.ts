"use server";

import { setBookingCouponCore } from "@/lib/coupons/booking-coupon";
import type { SetBookingCouponResult } from "@/lib/coupons/types";
import { readVisitor } from "@/lib/bookings/visitor";

/**
 * The payment step applies, changes or removes the coupon of a booking that is
 * waiting for its payment.
 *
 * Public on purpose, like the booking form: a guest has no session. It takes
 * the step's input as `unknown` and hands it to `setBookingCouponCore`
 * (`app/lib/coupons/booking-coupon.ts`), which checks it against a strict
 * schema, keeps a brake per caller, asks for the claim this browser holds on
 * the booking (never a bare id), judges the coupon on the booking's OWN
 * session type, price and address, answers within a deadline of its own and
 * says only what the public may hear. The door passes the visitor (her
 * address for the brake, her claims for the booking) and NOTHING else: the
 * deadline and the stand-ins of the core are not arguments of an action,
 * because every argument of an action comes from the browser.
 *
 * No `try` here: the core never throws, and `readVisitor` catches its own
 * failures (outside a request it is simply nobody). A rejected call can then
 * only be a transport failure, which the step treats as "could not check".
 */

// react-doctor-disable-next-line react-doctor/server-auth-actions
export async function setBookingCoupon(
  input: unknown,
): Promise<SetBookingCouponResult> {
  return setBookingCouponCore(input, { visitor: await readVisitor() });
}
