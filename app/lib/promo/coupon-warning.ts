import { isCouponLive } from "@/lib/coupons/rules";

/**
 * Why the coupon a promotional window announces would not work right now, as a
 * pure judgement over what the coupon is. It only WARNS: the window may name a
 * coupon that is switched off (an administrator prepares it ahead of the day),
 * but it must never go on announcing one nobody can use, so the page and the
 * save say it, and the public route (which never shows an unusable coupon)
 * asks its own questions of the same rules.
 *
 * The order is the order a person would fix them in: switched off first, then
 * the dates (not yet, or no more), then the uses.
 *
 *  - `inactive`: the coupon is switched off;
 *  - `not_started`: it has a start date that has not come;
 *  - `expired`: its end date has passed;
 *  - `exhausted`: every use it allows is taken.
 *
 * The dates are read by the rules' own `isCouponLive`, not by a second parser:
 * asked with only the start (resp. only the end), it answers exactly "has the
 * start come" (resp. "has the end not passed"), unreadable dates included.
 */
export type PromoCouponWarning =
  "inactive" | "not_started" | "expired" | "exhausted";

/** What the judgement needs of a coupon, in the dashboard's own words (`CouponView`). */
export type CouponStanding = {
  active: boolean;
  startsAt: string | null;
  endsAt: string | null;
  /** What is left of its limit, never negative; null when it has none. */
  usesLeft: number | null;
};

export function couponWarningOf(
  coupon: CouponStanding,
  now: Date,
): PromoCouponWarning | null {
  if (coupon.active !== true) return "inactive";
  if (
    !isCouponLive(
      { active: true, starts_at: coupon.startsAt, ends_at: null },
      now,
    )
  ) {
    return "not_started";
  }
  if (
    !isCouponLive(
      { active: true, starts_at: null, ends_at: coupon.endsAt },
      now,
    )
  ) {
    return "expired";
  }
  if (coupon.usesLeft !== null && coupon.usesLeft <= 0) return "exhausted";
  return null;
}
