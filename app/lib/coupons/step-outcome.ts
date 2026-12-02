import type { PreviewCouponOk, PreviewCouponResult } from "./preview";
import type { PublicCouponReason, SetBookingCouponResult } from "./types";

/**
 * What each answer the payment step can get about a coupon MEANS for the
 * screen, as pure functions: which notice is shown, whether the code goes on
 * being held, and whether the figures on screen are the coupon's, the online
 * discount's or the normal price.
 *
 * The answers come from four places (the preview, `setBookingCoupon`, the last
 * step's `coupon_refused` and the checkout's `coupon_unavailable`), and they
 * must say the same thing in the same words: one table here, held by tests,
 * instead of one `if` in each handler.
 *
 * Browser side: types only are imported from the server's modules (a
 * statement-level `import type`, which the guard tests' walk does not follow),
 * and nothing runs from them.
 *
 * THE RULE OF DOUBT. Whatever cannot be known (the check did not answer, the
 * transport failed, a figure is not a sane number) never leaves a discount on
 * screen: the figures return to the normal price, which is never LOWER than
 * what the bank can be asked for, so she can be charged less than she sees
 * but never more.
 */

/** A key of `booking.couponStep.errors`: the words the step shows. */
export type CouponNoticeKey =
  | "invalid"
  | "notForTreatment"
  | "notForBooking"
  | "needsNewsletter"
  | "couldNotCheck"
  | "rateLimited"
  | "invalidRequest"
  | "empty"
  | "notOpen";

/** Every notice, for the test that holds a text for each in both languages. */
export const COUPON_NOTICE_KEYS: readonly CouponNoticeKey[] = [
  "invalid",
  "notForTreatment",
  "notForBooking",
  "needsNewsletter",
  "couldNotCheck",
  "rateLimited",
  "invalidRequest",
  "empty",
  "notOpen",
];

/** Every reason any of the four answers can give, in the server's own words. */
export type CouponReason =
  PublicCouponReason | "rate_limited" | "invalid_request" | "not_open";

const NOTICE_OF: Record<CouponReason, CouponNoticeKey> = {
  invalid: "invalid",
  not_for_treatment: "notForTreatment",
  not_for_booking: "notForBooking",
  needs_newsletter: "needsNewsletter",
  could_not_check: "couldNotCheck",
  rate_limited: "rateLimited",
  invalid_request: "invalidRequest",
  not_open: "notOpen",
};

/** The notice of a reason. A reason this build does not know says "could not check". */
export function noticeOf(reason: unknown): CouponNoticeKey {
  return typeof reason === "string" && reason in NOTICE_OF
    ? NOTICE_OF[reason as CouponReason]
    : "couldNotCheck";
}

/**
 * Whether the browser goes on keeping a code the server refused for this
 * reason, to ask again when something changes (she picks another treatment,
 * the connection comes back).
 *
 *  - `invalid`: the code does not exist, is off, expired or used up: asking
 *    again would only say the same. Dropped.
 *  - `invalidRequest`: the step sent something the server does not take: a
 *    bug on our side, and never worth keeping. Dropped.
 *  - everything else depends on what she is booking or on the moment, so the
 *    code stays: a code from a link that does not apply to THIS treatment must
 *    still be there when she goes back and picks one it applies to.
 *  - `needsNewsletter` stays for the same reason, and more: the step WRITES it
 *    to the browser's copy even when she typed it (`persistOf`), so that going
 *    back to her details, ticking the news box and coming forward applies it
 *    with nothing typed again.
 */
export function keepsStored(notice: CouponNoticeKey): boolean {
  return notice !== "invalid" && notice !== "invalidRequest";
}

/** The reasons the public hears, from what a response body says. */
const PUBLIC_REASONS: ReadonlySet<string> = new Set<PublicCouponReason>([
  "invalid",
  "not_for_treatment",
  "not_for_booking",
  "needs_newsletter",
  "could_not_check",
]);

/**
 * The reason in the body of the checkout's `coupon_unavailable`, read as the
 * network's data: anything that is not one of the public reasons is
 * `could_not_check` (and in particular the team's own words never reach the
 * screen, even if a bug put them in the body).
 */
export function publicReasonOf(value: unknown): PublicCouponReason {
  return typeof value === "string" && PUBLIC_REASONS.has(value)
    ? (value as PublicCouponReason)
    : "could_not_check";
}

/** What a settled check leaves on screen. */
export type CouponOutcome =
  /** The coupon is the lower price: Price, Coupon, Total. */
  | { kind: "applied"; preview: PreviewCouponOk }
  /** Valid, but the online discount is equal or greater: it is not applied. */
  | { kind: "beaten"; preview: PreviewCouponOk }
  /** The booking no longer carries a coupon (or never did). */
  | { kind: "removed" }
  /**
   * No coupon: the figures are the normal price and `notice` says why.
   * `keepStored`: whether the code stays in the browser. `notOpen`: the booking
   * is not hers to change any more, so the form must stop believing it is
   * waiting for its payment.
   */
  | {
      kind: "refused";
      notice: CouponNoticeKey;
      keepStored: boolean;
      notOpen: boolean;
    };

type Refused = Extract<CouponOutcome, { kind: "refused" }>;

const refused = (
  notice: CouponNoticeKey,
  keepStored = keepsStored(notice),
): Refused => ({
  kind: "refused",
  notice,
  keepStored,
  notOpen: notice === "notOpen",
});

/** A whole, non-negative number of cents. */
const cents = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/**
 * Whether a preview's figures can be shown: whole cents, something to pay, and
 * never more than the list price. The server's answer is trusted for what it
 * says, not for being well formed: a figure that does not add up is "could not
 * check", never a total on the screen.
 */
function sane(answer: PreviewCouponOk): boolean {
  return (
    cents(answer.listCents) &&
    cents(answer.chargeCents) &&
    cents(answer.couponDiscountCents) &&
    cents(answer.onlineDiscountCents) &&
    answer.chargeCents > 0 &&
    answer.chargeCents <= answer.listCents
  );
}

/**
 * The preview's answer, as the screen takes it.
 *
 *   ok, source coupon, not beaten  -> applied (the coupon's figures)
 *   ok, source online, beaten      -> beaten  (the online discount's figures,
 *                                              "your coupon does not add")
 *   ok, anything else, or figures that do not add up -> could not check
 *   not ok                         -> the reason's notice, normal price
 *
 * A rejected promise (the transport) is `could_not_check` too, by the caller
 * (`step-run.ts`).
 */
export function outcomeOfPreview(answer: PreviewCouponResult): CouponOutcome {
  if (!answer || typeof answer !== "object") return refused("couldNotCheck");
  if (!answer.ok) return refused(noticeOf(answer.reason));
  if (!sane(answer)) return refused("couldNotCheck");
  if (answer.source === "coupon" && !answer.couponBeaten) {
    return { kind: "applied", preview: answer };
  }
  if (answer.source === "online" && answer.couponBeaten) {
    return { kind: "beaten", preview: answer };
  }
  return refused("couldNotCheck");
}

/** What `setBookingCoupon` answered, as the next move of the step. */
export type SetStep =
  /** The change went through: ask the preview for the figures. */
  { kind: "recheck" } | Extract<CouponOutcome, { kind: "removed" | "refused" }>;

/**
 * The answer of `setBookingCoupon` on a booking that is already waiting for its
 * payment.
 *
 *  - apply, ok: ask the preview (with the booking's id) for the figures.
 *    `applied: false` is the online discount beating a valid coupon: the
 *    preview says so as well, and that is what is drawn.
 *  - remove, ok: removed; the price is the normal one.
 *  - `not_open`: the booking cannot take a change. The notice is shown and the
 *    form stops treating the booking as hers to pay (`notOpen`).
 *  - any other refusal of an APPLY: the notice of its reason, no coupon.
 *  - any other refusal of a REMOVE, and `could_not_check` on either: the state
 *    of the booking is UNKNOWN. The step does not assume. It shows the normal
 *    price (which is never lower than what the booking can be charged) and the
 *    notice, and she may try again. A removal that did not answer is dropped
 *    from the browser anyway: she asked for it.
 */
export function outcomeOfSet(
  answer: SetBookingCouponResult,
  asked: "apply" | "remove",
): SetStep {
  if (!answer || typeof answer !== "object") return refused("couldNotCheck");
  if (answer.ok)
    return asked === "apply" ? { kind: "recheck" } : { kind: "removed" };
  if (answer.reason === "not_open") return refused("notOpen");
  return refused(
    noticeOf(answer.reason),
    asked === "apply" ? keepsStored(noticeOf(answer.reason)) : false,
  );
}

/** What `coupon_refused` (the last step) or `coupon_unavailable` (the checkout) leave on screen. */
export function outcomeOfRefusal(reason: PublicCouponReason): CouponOutcome {
  return refused(noticeOf(reason));
}
