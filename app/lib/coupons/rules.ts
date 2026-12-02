import type { CouponRejection, CouponRow, PublicCouponReason } from "./types";

/**
 * The pure rules of a coupon: its code, whether it is on, where it applies and
 * what it takes off. No database and no clock of its own: the callers read the
 * row and hand over `now`, so the dashboard, the payment step and the checkout
 * route can all ask the same functions and get the same number.
 *
 * Money is integer CENTS in here. Euros exist only at the edges (the price in
 * `service_tiers`, the figure on screen, Redsys), and the conversion happens
 * once, there, through `eurosToCents`. Every function is total: a value of the
 * wrong type or a number that is not a price answers "no" (or a zero charge,
 * see `bestCharge`), and never throws, so a corrupt row can only cost a client
 * her discount, never a payment page.
 *
 * Nothing in here judges WHETHER a coupon may be used: liveness is
 * `isCouponLive`, scope is `appliesToTier`, and who may use it, how many uses
 * are left and the rest belong to the judge (`validate.ts`). The amount
 * functions assume that judge already said yes.
 */

/**
 * The shape of a code. The one source: the form, the `?cupon=` link, the
 * save and the lookup all normalise through `normalizeCouponCode`.
 */
export const COUPON_CODE_PATTERN = /^[A-Z0-9_-]{3,32}$/;

/**
 * The least a booking may charge after a coupon. The bank does not take 0 € and
 * a coupon is not the way to a free session (design 2026-11-28, decision 3):
 * a coupon that would leave less than this does not apply to that treatment.
 * It guards the COUPON only: the online discount keeps behaving exactly as
 * `fullPaymentCharge` always did (the settings cap it at 50 %).
 */
export const MIN_CHARGE_CENTS = 100;

/**
 * A price in euros as whole cents. THE conversion of the edges: the checkout
 * route and the payment step use this one, never a hand-rolled `price * 100`,
 * which is not a whole number for most prices (`4.35 * 100` is
 * `434.99999999999994`). It is the expression `fullPaymentCharge` itself
 * starts from, so a price converted here and one converted there are the same
 * cents. Anything that is not a number gives NaN, which `bestCharge` refuses
 * as a price (it does not coerce `"19.99"` or `null` into one).
 */
export function eurosToCents(eur: number): number {
  return typeof eur === "number" ? Math.round(eur * 100) : Number.NaN;
}

/**
 * The same pattern read in either case, only to decide what to upper-case.
 * Deliberately WITHOUT the `u` flag: under `iu` the long "ſ" counts as an "s"
 * and would get in (see `normalizeCouponCode`).
 */
const CODE_ANY_CASE = new RegExp(COUPON_CODE_PATTERN.source, "i");

/**
 * The code a visitor typed, in the form it is stored: trimmed and in capitals,
 * or null when it cannot be a code. Spaces INSIDE are refused, not collapsed:
 * a code is one word. The shape is checked on what was typed, BEFORE the
 * upper-casing, because `toUpperCase` folds some letters into ASCII ("ß" into
 * "SS", the dotless "ı" into "I", the long "ſ" into "S"), and a code typed
 * with those would match one it does not spell. Never throws.
 */
export function normalizeCouponCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const typed = raw.trim();
  if (!CODE_ANY_CASE.test(typed)) return null;
  const code = typed.toUpperCase();
  return COUPON_CODE_PATTERN.test(code) ? code : null;
}

/**
 * What a stored bound looks like: `YYYY-MM-DD`, or that and a time WITH its
 * zone (`Z` or `+hh:mm`), which is how a `timestamptz` column comes back. A
 * bare date is that day's UTC midnight. A time with no zone is refused: it
 * would be read in the server's own zone, and a coupon must not start or end
 * at an hour that depends on where the code runs.
 */
const ISO_BOUND =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2}))?$/;

/**
 * An instant of the row as milliseconds: null when open, NaN when unreadable.
 * `Date.parse` alone is far too lenient to be the judge of a date (it reads
 * "1" as 2001 and "2026" as a year), so the text must look like an ISO-8601
 * instant first: whatever does not is unreadable, and unreadable is not live.
 */
function boundMs(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || !ISO_BOUND.test(value)) return Number.NaN;
  return Date.parse(value);
}

/**
 * Whether the coupon is on at `now`: switched on and inside its dates. Both
 * ends are inclusive, so a coupon that ends at 23:59:59 still works AT 23:59:59;
 * a missing date is open on that side. A date that cannot be read, or a `now`
 * that is not a date, is NOT live: an empty bound must never be what turns a
 * broken row into a coupon that never expires.
 *
 * The boundaries are the SQL function's too: `reserve_coupon` answers
 * `expired` only when `now() > ends_at` and `not_started` only when
 * `now() < starts_at`, so at the very instant of either bound both agree the
 * coupon is on. `migration.test.ts` pins the two together: change one and
 * change the other.
 */
export function isCouponLive(
  coupon: Pick<CouponRow, "active" | "starts_at" | "ends_at">,
  now: Date,
): boolean {
  if (coupon?.active !== true) return false;
  const at = now instanceof Date ? now.getTime() : Number.NaN;
  if (!Number.isFinite(at)) return false;
  const start = boundMs(coupon.starts_at);
  const end = boundMs(coupon.ends_at);
  if (start !== null && !(at >= start)) return false;
  if (end !== null && !(at <= end)) return false;
  return true;
}

/**
 * Whether the coupon covers this treatment. Both lists empty means
 * everything; otherwise it covers a session type that is listed AND every
 * session type of a listed service (the two lists add up, they do not narrow
 * each other). A list that is not a list (a null column, bad data) covers
 * NOTHING: "empty means everything" must never be what a malformed row falls
 * into.
 */
export function appliesToTier(
  coupon: Pick<CouponRow, "service_ids" | "tier_ids">,
  target: {
    serviceId: string | null | undefined;
    tierId: string | null | undefined;
  },
): boolean {
  const services = coupon?.service_ids;
  const tiers = coupon?.tier_ids;
  if (!Array.isArray(services) || !Array.isArray(tiers)) return false;
  if (services.length === 0 && tiers.length === 0) return true;
  const { serviceId, tierId } = target ?? {};
  return (
    (typeof tierId === "string" && tiers.includes(tierId)) ||
    (typeof serviceId === "string" && services.includes(serviceId))
  );
}

/** What the discount of a coupon needs from its row. */
export type CouponDiscount = Pick<
  CouponRow,
  "discount_type" | "discount_value"
>;

/** A price in whole cents the rules can work with, or null (not a price). */
function priceCents(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? value
    : null;
}

/**
 * What a percent leaves to pay. The ONE expression, shared by the online
 * discount and a percent coupon, and the very one `fullPaymentCharge` uses
 * (`round(price * (1 - p / 100))`): the checkout charges what the payment step
 * showed, and a coupon of the same percent as the online discount comes out to
 * the same cent, so it can never "win" on rounding alone. The discount is then
 * `list - final`, never rounded on its own (the two roundings disagree at half
 * a cent).
 */
function percentLeaves(listCents: number, percent: number): number {
  return Math.round(listCents * (1 - percent / 100));
}

/**
 * What the coupon takes off a price, in cents, or null when it does not apply
 * to this price: the price is not a positive whole number of cents, the coupon
 * is malformed (a percent outside 1..99, a non-whole or non-positive value),
 * it would take off nothing, or it would leave less than `MIN_CHARGE_CENTS` to
 * pay. A null is "this coupon does not apply to this treatment", never a
 * smaller discount: nobody is offered 3 € of a 5 € coupon.
 *
 * It does NOT check that the coupon is live, covers this treatment or may be
 * used by this client: the judge (`validate.ts`) is the only producer of the
 * coupon handed in here, and a row that never went through it must not be
 * priced.
 */
export function couponDiscountCents(
  coupon: CouponDiscount | null | undefined,
  listCents: number,
): number | null {
  const list = priceCents(listCents);
  if (list === null || !coupon) return null;
  const value = coupon.discount_value;
  if (!Number.isSafeInteger(value) || value <= 0) return null;

  let discount: number;
  if (coupon.discount_type === "percent") {
    if (value > 99) return null;
    discount = list - percentLeaves(list, value);
  } else if (coupon.discount_type === "fixed") {
    discount = value;
  } else {
    return null;
  }
  if (discount <= 0 || list - discount < MIN_CHARGE_CENTS) return null;
  return discount;
}

/** What the price came to: the coupon, the online discount, or the list. */
export type ChargeSource = "coupon" | "online" | "none";

export type BestCharge = {
  /**
   * What the bank is asked for. It can be 0 (an online discount of 100 %, or a
   * list price that is not a price) and, on the online path, UNDER
   * `MIN_CHARGE_CENTS` (50 % of 190 cents is 95): the floor guards only the
   * coupon. The caller (the checkout, the payment step) must REFUSE any
   * `chargeCents <= 0` and never open a payment for it.
   */
  chargeCents: number;
  /** Which discount, if any, produced `chargeCents`. */
  source: ChargeSource;
  /**
   * What the coupon took off: 0 unless `source` is `coupon`. This is what the
   * redemption records, so it is only ever an amount that was really charged
   * less.
   */
  couponDiscountCents: number;
  /** What the online discount took off: 0 unless `source` is `online`. */
  onlineDiscountCents: number;
  /**
   * The coupon applied to this price but did not win: the online discount was
   * the lower or the equal price, so `source` is not `coupon` and the coupon
   * is not spent. This is what the payment step answers with "your coupon does
   * not add up". False for a coupon that does not apply to this price at all
   * (the floor, a malformed value) and when there is no coupon.
   */
  couponBeaten: boolean;
};

/**
 * What to charge for a booking paid on the website: the LOWER of the list
 * price less the online discount and the list price less the coupon. They
 * never add up (design 2026-11-28, decisions 1 and §11.4), and on a tie the
 * online discount wins: the coupon is then not used, so it is not spent. That
 * is `couponBeaten`: the coupon APPLIED to this price and lost, which is what
 * the payment step tells the client ("your coupon does not add up"). A coupon
 * that does not apply to the price at all (it would leave under 1 €) is not
 * beaten, it is simply not there, so `coupon !== null && source !== "coupon"`
 * is NOT the test.
 *
 * With no coupon (or one that does not apply to this price) the answer is
 * exactly `fullPaymentCharge`'s: `onlineDiscountPercent` is the figure of
 * `app_settings.payments` and goes through the same expression, so the step
 * and the checkout cannot disagree. A percent outside 0..100, or one that is
 * not a number, is no discount at all (a setting that cannot be read must
 * never charge less than the centre set).
 *
 * `chargeCents` is NOT guaranteed to be payable. `MIN_CHARGE_CENTS` guards
 * only the coupon, so on the online path the charge can be under it (50 % of
 * 190 cents is 95) or 0 (an online discount of 100 %, which the settings never
 * allow but this function does not judge). `listCents` must be a positive
 * whole number of cents: anything else (NaN, a negative, euros with decimals)
 * is a bug of the caller and the answer is a charge of 0 with source `none`.
 * Callers (the checkout, the payment step) MUST therefore refuse any
 * `chargeCents <= 0` (the checkout does the same today when `fullPaymentCharge`
 * throws) and never open a payment for it.
 *
 * It does NOT check that the coupon is live, covers this treatment or may be
 * used by this client: the judge (`validate.ts`) is the only producer of the
 * coupon handed in here.
 */
export function bestCharge(input: {
  listCents: number;
  onlineDiscountPercent: number;
  coupon: CouponDiscount | null;
}): BestCharge {
  const list = priceCents(input?.listCents);
  if (list === null) {
    return {
      chargeCents: 0,
      source: "none",
      couponDiscountCents: 0,
      onlineDiscountCents: 0,
      couponBeaten: false,
    };
  }

  const percent = input.onlineDiscountPercent;
  const online = percentLeaves(
    list,
    typeof percent === "number" &&
      Number.isFinite(percent) &&
      percent >= 0 &&
      percent <= 100
      ? percent
      : 0,
  );
  const couponOff = couponDiscountCents(input.coupon, list);

  // Strictly lower: on a tie the online discount keeps it.
  if (couponOff !== null && list - couponOff < online) {
    return {
      chargeCents: list - couponOff,
      source: "coupon",
      couponDiscountCents: couponOff,
      onlineDiscountCents: 0,
      couponBeaten: false,
    };
  }
  if (online < list) {
    return {
      chargeCents: online,
      source: "online",
      couponDiscountCents: 0,
      onlineDiscountCents: list - online,
      couponBeaten: couponOff !== null,
    };
  }
  return {
    chargeCents: list,
    source: "none",
    couponDiscountCents: 0,
    onlineDiscountCents: 0,
    couponBeaten: false,
  };
}

/**
 * What the public is told for each internal reason. Few on purpose (design
 * §5): a code that does not exist, is off, has not started, has ended or is
 * used up is the same "not valid", so nobody can tell a typo from a real
 * coupon that is out; a personal condition and the per-client limit are the
 * same "not available for this booking", without saying which. The one
 * exception is `needs_newsletter` (see `PublicCouponReason`): the newsletter is
 * the only thing she lacks, and she is told, so she can subscribe and use it.
 * Total: a new reason does not compile until it is placed here.
 */
export function publicReasonOf(reason: CouponRejection): PublicCouponReason {
  switch (reason) {
    case "not_found":
    case "inactive":
    case "not_started":
    case "expired":
    case "exhausted":
      return "invalid";
    case "not_for_treatment":
    case "below_minimum":
      return "not_for_treatment";
    case "client_limit":
    case "not_eligible":
    case "eligibility_unreadable":
      return "not_for_booking";
    case "needs_newsletter":
      return "needs_newsletter";
    case "could_not_check":
      return "could_not_check";
    default: {
      const unreachable: never = reason;
      void unreachable;
      // A reason this code does not know: the least it can say.
      return "invalid";
    }
  }
}
