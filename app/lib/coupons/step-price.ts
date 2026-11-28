import type { PreviewCouponOk } from "./preview";

/**
 * The numbers of the price block of the payment step (Price, Coupon, Total),
 * from what the form already knows (the session type's price and the online
 * discount, `fullPaymentCharge`) and, when the server has answered about a
 * coupon, from ITS answer.
 *
 * THE TOTAL IS THE SERVER'S whenever a preview answered: the cents of
 * `chargeCents`, and the lines above it are the cents the server says, never
 * recomputed from a percent (a percent of a price rounds one way here and
 * another way at the bank, and the page would show a number nobody charges).
 * All of them come from the one answer, the list price included: the form's
 * own read of the session type's price is separate and may differ for a moment
 * after an edit in the dashboard, and a Price that does not add up with its
 * own Total is worse than either.
 *
 * Browser side: types only come from the server's modules.
 */

export type PriceBlock = {
  /** Before any discount. */
  listEur: number;
  /** The online discount's line: 0 means no line. */
  onlineDiscountEur: number;
  /** The coupon's line, only when the coupon is the price that applies. */
  couponDiscountEur: number;
  /** What the bank is asked for. */
  totalEur: number;
  /** Whose figures these are. */
  source: "coupon" | "online" | "normal";
};

/** Euros from whole cents. The one conversion on this side. */
const euros = (cents: number): number => cents / 100;

/**
 * The block, or null when nothing is known to be shown yet (no price from the
 * form and no answer from the server).
 *
 *  - an `applied` preview: the coupon's line, no online line (the discounts do
 *    not add: the lower price is the one charged);
 *  - a `beaten` preview: the online line, no coupon line;
 *  - no preview: today's block, from the form's own figures.
 */
export function priceBlock({
  normal,
  preview,
}: {
  /** The form's price and what `fullPaymentCharge` says to charge, both in euros. */
  normal: { listEur: number; chargeEur: number } | null;
  preview: PreviewCouponOk | null;
}): PriceBlock | null {
  if (preview) {
    return {
      listEur: euros(preview.listCents),
      onlineDiscountEur:
        preview.source === "online" ? euros(preview.onlineDiscountCents) : 0,
      couponDiscountEur:
        preview.source === "coupon" ? euros(preview.couponDiscountCents) : 0,
      totalEur: euros(preview.chargeCents),
      source: preview.source,
    };
  }
  if (!normal) return null;
  return {
    listEur: normal.listEur,
    // As the step has always computed it: to the cent.
    onlineDiscountEur:
      Math.round((normal.listEur - normal.chargeEur) * 100) / 100,
    couponDiscountEur: 0,
    totalEur: normal.chargeEur,
    source: "normal",
  };
}
