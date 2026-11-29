import { effectivePayment } from "@/lib/payments/amounts";

/**
 * What the booking page says about a coupon, as plain data: the types of the
 * read and the one line the payment panel draws. PURE and safe to import in
 * the browser: it names no table and holds no client (the read that fills it
 * is `booking-coupon-view.ts`, server only, which the browser must never reach:
 * `coupons-writes.test.ts` fails a browser-reachable module that queries the
 * coupons' tables).
 *
 * THE PANEL'S FIGURES ARE NOT TOUCHED BY THIS FILE. A booking that took a
 * coupon already carries the FINAL price in `bookings.price_eur` (the checkout
 * writes it, so the whole payment machinery, the webhook's comparison, the
 * ledger and the refund, works on the discounted number). What was paid, what
 * is owed and the refund state therefore come out of `effectivePayment`
 * exactly as they did before coupons, and nothing here subtracts anything: the
 * line only SAYS what the checkout did, from the photo the use keeps (`list`,
 * `discount`, `final`). Subtracting the discount again would show a booking as
 * overpaid. `booking-coupon-line.test.ts` pins that for a paid, a pending, a
 * cancelled and a refunded booking.
 *
 * The amount on the line is what the order was PRICED at, not a claim that it
 * was paid: a booking that came back from the bank unpaid still has its use,
 * and the line says so with the payment word the panel already shows
 * (`effectivePayment(...).status`), never with its own.
 */

/** One use of a coupon on one booking, as the booking page needs it. */
export type BookingCouponView = {
  /** The code at the time of the use (a photo: it never changes later). */
  code: string;
  /** Cents. `listCents = discountCents + finalCents`, as the database insists. */
  listCents: number;
  discountCents: number;
  finalCents: number;
  /**
   * The use counts toward the coupon's limits: false only when the booking is
   * cancelled (`isLiveBookingStatus`), when the use is free again.
   */
  live: boolean;
};

/** What `effectivePayment` reads of a booking: nothing about a coupon. */
export type PaymentInput = Parameters<typeof effectivePayment>[0];

/** The one line, in euros (the edge), ready to be worded. */
export type CouponRow = {
  code: string;
  listEur: number;
  discountEur: number;
  /** What the order was priced at with the coupon: the booking's own price. */
  totalEur: number;
  /**
   * The payment word of the panel (`paid`, `pending`, `refunded`...), taken
   * from `effectivePayment`, so the line cannot disagree with the badge.
   */
  paymentStatus: string;
  /** Drawn dimmed, with the note that the use is free: the booking is cancelled. */
  dimmed: boolean;
  /**
   * The booking's price NOW, only when it is not the one the order was priced
   * at: somebody changed it afterwards (the edit screen re-prices a booking
   * whose session type or place changes). The use keeps its photo, so the line
   * would otherwise claim a total the panel next to it contradicts. Null when
   * they agree, which is every booking the checkout priced and nobody touched.
   */
  priceNowEur: number | null;
};

const euros = (cents: number): number => cents / 100;

/** The booking's own price when it is not what the use was priced at. */
function priceChangedTo(
  price: PaymentInput["price_eur"],
  finalCents: number,
): number | null {
  if (price == null) return null;
  const now = Number(price);
  if (!Number.isFinite(now)) return null;
  return Math.round(now * 100) === finalCents ? null : now;
}

/**
 * The line of a booking's coupon, or null when there is none to show (the
 * booking took no coupon, or it could not be read: the page then says nothing
 * about coupons and is the page it always was).
 */
export function couponRowOf(
  view: BookingCouponView | null,
  booking: PaymentInput,
): CouponRow | null {
  if (!view) return null;
  return {
    code: view.code,
    listEur: euros(view.listCents),
    discountEur: euros(view.discountCents),
    totalEur: euros(view.finalCents),
    paymentStatus: effectivePayment(booking).status,
    dimmed: !view.live,
    priceNowEur: priceChangedTo(booking.price_eur, view.finalCents),
  };
}
