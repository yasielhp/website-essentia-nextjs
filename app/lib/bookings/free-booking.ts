import { getAdminClient } from "@/lib/insforge-admin";
import { effectivePayment, isPrepaid } from "@/lib/payments/amounts";

/**
 * Why a booking that exists cannot be given away, or null when it can. SERVER
 * ONLY; who may do it (`canGiveFree`) is the caller's to ask.
 *
 * One already given away passes, so an edit that saves it again is not refused.
 */
export async function freeBookingProblem(
  bookingId: string,
): Promise<
  | "not_found"
  | "has_payment"
  | "prepaid_booking"
  | "has_coupon"
  | "failed"
  | null
> {
  const { data, error } = await getAdminClient()
    .database.from("bookings")
    .select(
      "status, payment_status, payment_mode, price_eur, amount_paid_eur, bonus_id, coupon_id",
    )
    .eq("id", bookingId)
    .maybeSingle();
  if (error) return "failed";
  const row = data as {
    status: string | null;
    payment_status: string | null;
    payment_mode: string | null;
    price_eur: number | string | null;
    amount_paid_eur: number | string | null;
    bonus_id?: string | null;
    coupon_id?: string | null;
  } | null;
  if (!row) return "not_found";
  if (row.payment_mode === "free") return null;
  if (Number(row.amount_paid_eur ?? 0) > 0) return "has_payment";
  if (row.bonus_id || isPrepaid(row.payment_mode)) return "prepaid_booking";
  if (row.coupon_id) return "has_coupon";
  // A booking from before deposits that reads as settled counts its price as
  // income: giving it away now would take that figure out of the past.
  if (row.payment_mode === null && effectivePayment(row).status === "paid") {
    return "has_payment";
  }
  return null;
}
