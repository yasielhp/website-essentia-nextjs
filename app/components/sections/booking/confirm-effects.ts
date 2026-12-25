import type { DetailsState } from "@/types";
import type { CouponView } from "@/lib/coupons/step-state";
import type { PublicCouponReason } from "@/lib/coupons/types";
import type { ConfirmResult } from "./booking-submit";
import type { RedsysFormData } from "./steps/payment-overlay";

/**
 * What the form DOES with each answer of the last step (`confirmBooking`): what
 * is wiped from the browser, what it believes about the booking, where the
 * visitor goes, what is said on the page and what the coupon of the step is
 * told. A pure function, so the order that matters is held by a test and not
 * by a comment: a decision made here cannot be undone by a line added later in
 * the handler.
 *
 * THE LINE THAT MATTERS: `clearVisit` and `settled`.
 *
 *  - `clearVisit` wipes the saved visit (her details, her draft) from the
 *    browser. It is for the moment a booking EXISTS (or turned out to exist):
 *    nothing is half-finished any more. An answer that made no booking leaves
 *    the visit alone: a refused coupon used to be able to wipe it and tell her
 *    the booking had been requested.
 *  - `settled` is what the form believes about its booking: `promoted` (it is a
 *    booking waiting for its payment, so the next press goes straight to the
 *    checkout and never asks the server to confirm a draft that is not one
 *    any more), `alreadyConfirmed`, `reset` (it believed wrong: the next press
 *    asks the server), or `unchanged`.
 *
 * `couponRefused` is the one that leaves BOTH alone: the booking is still a
 * draft. `couponUnavailable`, `priceChanged` and `paymentTryAgain` come AFTER
 * the booking was made: the form must say `promoted`, or its next press would
 * confirm the booking again, be answered "not a draft" and tell her it "was
 * already confirmed".
 *
 * Browser side: types only come from other modules.
 */

export type ConfirmNext =
  /** She stays on the step. */
  | { to: "stay" }
  | { to: "details"; errors: Partial<Record<keyof DetailsState, string>> }
  | { to: "datetime" }
  | { to: "redsys"; formData: RedsysFormData }
  | { to: "alreadyPaid" }
  | { to: "giftPaid" }
  | { to: "unpaid" };

/** A sentence over the step, besides the coupon's own notice. */
export type ConfirmProblem =
  | "failed"
  | "busy"
  | "priceChanged"
  | "paymentTryAgain"
  /**
   * The coupon was not applied and nothing was charged (a refusal at the last
   * step, or at the bank's door). It is said in the coupon row too, inside the
   * summary; this is the line next to the button, where she is looking.
   */
  | "couponNotApplied"
  /** The gift card was refused at the last step; its row says why. */
  | "giftNotApplied";

export type ConfirmEffects = {
  clearVisit: boolean;
  settled: "promoted" | "alreadyConfirmed" | "reset" | "unchanged";
  /** The booking the server made or the checkout refers to, when the form must keep its id. */
  bookingId: string | null;
  next: ConfirmNext;
  /** The hour was taken: the calendar's own message, not the step's. */
  slotTaken: boolean;
  /** The hour is already past: the calendar says so instead of "taken". */
  hourPassed: boolean;
  problem: ConfirmProblem | null;
  /**
   * The coupon row is brought into view: its notice is about to appear there,
   * and the button she pressed is below the summary card.
   */
  scrollToCoupon: boolean;
  coupon:
    | { kind: "none" }
    | {
        kind: "refused";
        reason: PublicCouponReason;
        nothingCharged: boolean;
      }
    /** Ask again for the code she holds: the price may have changed. */
    | { kind: "recheck" };
};

const NOTHING: ConfirmEffects = {
  clearVisit: false,
  settled: "unchanged",
  bookingId: null,
  next: { to: "stay" },
  slotTaken: false,
  hourPassed: false,
  problem: null,
  scrollToCoupon: false,
  coupon: { kind: "none" },
};

/** A booking was made (or already was) and the payment goes on. */
const MADE: ConfirmEffects = {
  ...NOTHING,
  clearVisit: true,
  settled: "promoted",
};

/**
 * What the form was doing when it got the answer, which changes what some
 * answers mean to her.
 */
export type ConfirmContext = {
  /**
   * A coupon was in play: one was sent to the last step and the checkout was
   * told the total on screen (`expectedChargeCents`). Without one, the form
   * sent no expectation, and a `changed` from the checkout is only "the booking
   * moved under the request", which says nothing about a price she was shown.
   * Defaults to true, the meaning every answer had before.
   */
  couponInPlay?: boolean;
};

export function effectsOfConfirm(
  result: ConfirmResult,
  { couponInPlay = true }: ConfirmContext = {},
): ConfirmEffects {
  switch (result.kind) {
    // Nothing was written: her details are not in order, the terms box most of
    // all. Back to the details step, with each error under its field.
    case "incomplete":
      return { ...NOTHING, next: { to: "details", errors: result.errors } };

    // Nothing was confirmed and nothing charged: she stays on the step, told
    // why, and may press again.
    case "failed":
    case "busy":
      return { ...NOTHING, problem: result.kind };

    // The hour went to another booking while she was confirming: her draft is
    // still hers. Back to the calendar, to pick another.
    case "slotTaken":
      return { ...NOTHING, slotTaken: true, next: { to: "datetime" } };

    // The day and hour are already past: back to the calendar, the rest of
    // her booking as it was, with the calendar's notice saying why.
    case "hourPassed":
      return {
        ...NOTHING,
        slotTaken: true,
        hourPassed: true,
        next: { to: "datetime" },
      };

    // The coupon does not work: nothing written, the draft is still a draft.
    // She stays, the coupon is cleared and the notice says why. The visit is
    // NOT wiped and the form does NOT believe it has a booking.
    case "couponRefused":
      return {
        ...NOTHING,
        problem: "couponNotApplied",
        scrollToCoupon: true,
        coupon: {
          kind: "refused",
          reason: result.reason,
          nothingCharged: false,
        },
      };

    // Confirmed somewhere else, so no payment is opened from here: what was
    // saved is gone and she is told, in a line that stays on the page.
    case "alreadyConfirmed":
      return { ...NOTHING, clearVisit: true, settled: "alreadyConfirmed" };

    case "redsys":
      return { ...MADE, next: { to: "redsys", formData: result.formData } };

    // Confirmed by her gift card: nothing goes to the bank.
    case "giftPaid":
      return { ...MADE, next: { to: "giftPaid" } };

    // The booking was made and the card did not pay for it: she stays, told
    // why in the card's row, and the next press pays the booking she has.
    case "giftRefused":
      return {
        ...MADE,
        bookingId: result.bookingId,
        problem: "giftNotApplied",
        scrollToCoupon: true,
      };

    // Paid already (another tab, the back button after paying).
    case "alreadyPaid":
      return { ...MADE, next: { to: "alreadyPaid" } };

    // The payment could not be opened; the booking stands and is chased.
    case "unpaid":
      return { ...MADE, next: { to: "unpaid" } };

    // The booking was made and the coupon died on the way to the bank. The
    // server has taken it off the booking: she is told, nothing was charged,
    // and the price is the normal one until she presses again.
    case "couponUnavailable":
      return {
        ...MADE,
        bookingId: result.bookingId,
        problem: "couponNotApplied",
        scrollToCoupon: true,
        coupon: {
          kind: "refused",
          reason: result.reason,
          nothingCharged: true,
        },
      };

    // The booking waits for its payment but its price is not the one she saw.
    // With NO coupon in play nothing was shown that could have changed (the
    // form sent no expected total): "the price has changed" would be a claim
    // about a price she was never told apart from the ordinary one, so the
    // neutral line is said, and there is no coupon to ask about again.
    case "priceChanged":
      if (!couponInPlay) {
        return {
          ...MADE,
          bookingId: result.bookingId,
          problem: "failed",
        };
      }
      return {
        ...MADE,
        bookingId: result.bookingId,
        problem: "priceChanged",
        scrollToCoupon: true,
        coupon: { kind: "recheck" },
      };

    case "paymentTryAgain":
      return {
        ...MADE,
        bookingId: result.bookingId,
        problem: "paymentTryAgain",
      };

    // What the form believed about the booking is out of date. It does not
    // wipe her visit (it never decided one was finished) and it stops
    // believing the booking is hers to pay: the next press asks the server.
    case "notOpen":
      return { ...NOTHING, settled: "reset", problem: "failed" };
  }
}

/**
 * The coupon to note as USED: the one that was applied on screen when the
 * booking goes to the bank, or turns out to be paid already. The confirmation
 * page forgets a stored code only if it is this one (`settleUsedCode`). A code
 * the online discount beat, or one refused for this treatment, was not used by
 * the booking, so it is not noted and stays hers after paying.
 *
 * `view` is the one on screen when she pressed the button, not a later one.
 */
export function usedCouponCode(
  view: Pick<CouponView, "line" | "codeToSend">,
  next: ConfirmNext,
): string | null {
  if (view.line !== "applied" || !view.codeToSend) return null;
  return next.to === "redsys" || next.to === "alreadyPaid"
    ? view.codeToSend
    : null;
}
