/**
 * A web booking that is waiting for the bank: made at the last step of the
 * public form, its payment opened (or about to be), and no money in yet.
 *
 * One rule, read in three places so they cannot drift apart: the expiry cron
 * releases such a booking after its half hour (`isExpiredUnpaid`), the
 * dashboard calendar does not draw it (`isCalendarBooking`, owner's decision of
 * 2026-12-06: until the money arrives it is not an appointment anybody has to
 * be there for), and the hourly Google sync never copies it (it takes only
 * `confirmed` and `paid` bookings, so it needs no rule of its own).
 *
 * The booking still HOLDS its hour in the database while it waits
 * (`bookings_no_overlap` covers every status but `draft` and `cancelled`): not
 * drawing it is a matter of the calendar, not of availability.
 *
 * Pure and client-safe.
 */

/** The payment states that hold no money and may still be paid. */
export const AWAITING_PAYMENT_STATUSES = ["pending", "failed"] as const;

/**
 * The roles that make a booking at the desk (the dashboard's «New booking»).
 * A desk booking waiting for a payment link is the team's own: the calendar
 * draws it (striped, as any pending one) and only its link's deadline releases
 * its hour (`payment-link.ts`).
 */
export const DESK_ROLES = ["admin", "staff", "partner"] as const;

/** The payment modes of an online booking (`deposit` only before 2026-11-24). */
export const ONLINE_PAYMENT_MODES = ["full", "deposit"] as const;

export type PaymentWaitFields = {
  status: string | null | undefined;
  payment_status: string | null | undefined;
  payment_mode: string | null | undefined;
};

/**
 * `pending`, its payment `pending` or `failed`, and paid online (`full`, or a
 * `deposit` booked before 2026-11-24). A pending booking with no payment mode
 * (made before deposits, waiting for the team) is not one: nobody is at the
 * bank for it. Nor is one that holds money (`paid`, `deposit_paid`): the bank
 * has answered.
 */
export function isAwaitingBankPayment(booking: PaymentWaitFields): boolean {
  return (
    booking.status === "pending" &&
    (AWAITING_PAYMENT_STATUSES as readonly string[]).includes(
      booking.payment_status ?? "",
    ) &&
    (ONLINE_PAYMENT_MODES as readonly string[]).includes(
      booking.payment_mode ?? "",
    )
  );
}
