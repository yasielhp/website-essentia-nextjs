/**
 * What a coupon is, as the database stores it, and the words the rules use to
 * say no. Types only: nothing here runs, so the dashboard, the server actions
 * and the tests can all import it.
 */
import type { BestCharge, ChargeSource } from "./rules";

/**
 * One row of `coupons`, with the columns the migration defines (snake_case,
 * as the rows come back from the database).
 */
export type CouponRow = {
  id: string;
  /** Unique, upper case, `COUPON_CODE_PATTERN`. */
  code: string;
  /** Internal name for the team; the public never sees it. */
  name: string;
  discount_type: "percent" | "fixed";
  /**
   * `percent`: a whole number from 1 to 99. `fixed`: CENTS, a whole number
   * (never euros: money is integer cents inside the rules).
   */
  discount_value: number;
  /** Whole services the coupon covers. Both lists empty means everything. */
  service_ids: string[];
  /** Single session types the coupon covers (see `service_ids`). */
  tier_ids: string[];
  /** ISO instants; null is open on that side. */
  starts_at: string | null;
  ends_at: string | null;
  /** Total uses allowed; null is no limit. */
  max_redemptions: number | null;
  /** Uses per client (per booking e-mail). */
  max_per_client: number;
  /**
   * Who may use it, as the jsonb column holds it. Read it only through
   * `parseEligibility` (`eligibility.ts`): what that cannot read reaches
   * nobody.
   */
  eligibility: unknown;
  active: boolean;
};

/**
 * Why a coupon was refused, in the team's own words (logs, the dashboard, the
 * history of a booking). NOT what the public is told: that is
 * `PublicCouponReason`, deliberately fewer, through `publicReasonOf`.
 */
export type CouponRejection =
  /** No coupon has that code. */
  | "not_found"
  /** Switched off. */
  | "inactive"
  | "not_started"
  | "expired"
  /** Every use is taken (`max_redemptions`). */
  | "exhausted"
  /** This client already used it as many times as `max_per_client` allows. */
  | "client_limit"
  /** The treatment is outside the coupon's services and session types. */
  | "not_for_treatment"
  /** It would leave less to pay than the bank accepts (`MIN_CHARGE_CENTS`). */
  | "below_minimum"
  /** The client does not meet the coupon's conditions. */
  | "not_eligible"
  /** The eligibility could not be read, or its segment is gone: nobody qualifies. */
  | "eligibility_unreadable"
  /** The check did not finish in time or the data could not be read. */
  | "could_not_check";

/**
 * The only reasons the public hears. Few on purpose, so the form does not tell
 * a stranger which condition she failed: "not valid" covers a code that does
 * not exist, one that is off, early, expired or used up, without telling them
 * apart.
 */
export type PublicCouponReason =
  "invalid" | "not_for_treatment" | "not_for_booking" | "could_not_check";

/**
 * The answer of the judge (`validate.ts`): the coupon that was accepted with
 * what it makes the booking cost, or why not. `reason` is for the team (logs,
 * the dashboard, the history of a booking) and must NEVER be sent to the
 * browser: what a visitor is told is `publicReason`, which says less on
 * purpose. On success `charge` is what the payment step shows and the checkout
 * charges; when `charge.couponBeaten` is true the coupon is still accepted but
 * the online discount was the lower price, so it is not the one applied (the
 * step explains it, the judge does not turn it into a refusal).
 */
export type CouponVerdict =
  | { ok: true; coupon: CouponRow; charge: BestCharge }
  | {
      ok: false;
      reason: CouponRejection;
      publicReason: PublicCouponReason;
    };

/**
 * What the browser may be told about a verdict (`toPublicVerdict`): explicit
 * fields only, so a field added to the row or to the verdict later (the
 * internal name, the eligibility, the limits, the team's own reason) cannot
 * leak by being spread into a response. Money is in cents. A refusal carries
 * the PUBLIC reason alone.
 */
export type PublicCouponVerdict =
  | {
      ok: true;
      code: string;
      discountType: CouponRow["discount_type"];
      discountValue: number;
      /** The booking's list price: what it costs before any discount. */
      listCents: number;
      /** What the bank is asked for. */
      chargeCents: number;
      couponDiscountCents: number;
      onlineDiscountCents: number;
      source: ChargeSource;
      /** The coupon applied to this price but the online discount was lower. */
      couponBeaten: boolean;
    }
  | { ok: false; reason: PublicCouponReason };
