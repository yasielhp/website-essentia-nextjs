import { couponWarningOf } from "@/lib/promo/coupon-warning";
import type { CouponFormState } from "./form-state";

/**
 * What the pill of a coupon's page says of the coupon AS SAVED: off, on, or on
 * but unable to work now (not started, expired, no uses left). Pure over what
 * the page holds of the saved coupon (its baseline, which a save moves forward)
 * and its live uses; the rules are the promotional window's own judgement of a
 * coupon (`couponWarningOf`, itself the judge's `isCouponLive` for the dates),
 * so the page says "expired" exactly when the checkout would refuse it for it.
 */
export type CouponStanding =
  | { kind: "off" }
  | { kind: "on" }
  | { kind: "blocked"; reason: "not_started" | "expired" | "exhausted" };

export function standingOf(
  saved: Pick<
    CouponFormState,
    "active" | "originalStartsAt" | "originalEndsAt" | "maxRedemptions"
  >,
  /** How many live uses it has. */
  uses: number,
  now: Date,
): CouponStanding {
  if (!saved.active) return { kind: "off" };
  const limit = /^\d+$/.test(saved.maxRedemptions.trim())
    ? Number(saved.maxRedemptions.trim())
    : null;
  const reason = couponWarningOf(
    {
      active: true,
      startsAt: saved.originalStartsAt,
      endsAt: saved.originalEndsAt,
      usesLeft: limit === null ? null : Math.max(0, limit - Math.max(0, uses)),
    },
    now,
  );
  return reason === null || reason === "inactive"
    ? { kind: "on" }
    : { kind: "blocked", reason };
}
