"use server";

import { AuthError, requireRole } from "@/lib/auth-guard";
import { bookingAccess } from "@/lib/bookings/booking-access";
import type { BookingCouponView } from "@/lib/coupons/booking-coupon-line";
import { readBookingCoupon } from "@/lib/coupons/booking-coupon-view";

/**
 * The coupon a booking took, for its page in the dashboard: the code, the list
 * price, the discount, and what the order was priced at, with whether the use
 * still counts (a cancelled booking frees it).
 *
 * Read through the service key, so the rule the browser's key used to keep is
 * kept here, as in every dashboard action on ONE booking: admin and staff see
 * any booking, a partner only her own, anybody else none. A booking she may not
 * see answers the same `null` as one with no coupon, so the answer says nothing
 * about which of the two it was. Any failure is `null` too: the page then is
 * the one it always was (the core never throws, and answers `null` on a
 * database without the coupons migration, which the live one has had since
 * 2026-11-28).
 */
export async function fetchBookingCoupon(
  accessToken: string | null,
  bookingId: string,
): Promise<BookingCouponView | null> {
  try {
    const actor = await requireRole(accessToken);
    if (!(await bookingAccess(actor, bookingId)).ok) return null;
  } catch (err) {
    if (err instanceof AuthError) return null;
    console.error("[bookingCoupon] could not check who is asking", err);
    return null;
  }
  return readBookingCoupon(bookingId);
}
