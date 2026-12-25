import { canaryDayOf } from "./form-state";
import type { CouponUse, CouponView } from "./read";
import { isCouponLive } from "./rules";

/**
 * What the list and the uses panel show, decided apart from the markup: each
 * function takes what the server answered and returns plain values the screen
 * only has to put into words. Pure; the server's modules are type imports.
 */

/** How the discount reads: a percent as it is, a fixed amount in cents. */
export type DiscountLabel =
  { kind: "percent"; value: number } | { kind: "fixed"; cents: number };

export function discountLabel(
  coupon: Pick<CouponView, "discountType" | "discountValue">,
): DiscountLabel {
  return coupon.discountType === "percent"
    ? { kind: "percent", value: coupon.discountValue }
    : { kind: "fixed", cents: coupon.discountValue };
}

/** What a coupon applies to: everything, or so many services and so many treatments. */
export type ScopeLabel =
  { kind: "everything" } | { kind: "some"; services: number; tiers: number };

export function scopeLabel(
  coupon: Pick<CouponView, "serviceIds" | "tierIds">,
): ScopeLabel {
  const services = coupon.serviceIds.length;
  const tiers = coupon.tierIds.length;
  return services + tiers === 0
    ? { kind: "everything" }
    : { kind: "some", services, tiers };
}

/** "12 of 50" or, with no limit, "12". Never negative on the left or the right. */
export type UsesLabel = {
  used: number;
  limit: number | null;
  left: number | null;
};

export function usesLabel(
  coupon: Pick<CouponView, "uses" | "maxRedemptions" | "usesLeft">,
): UsesLabel {
  const used = Math.max(0, coupon.uses);
  if (coupon.maxRedemptions === null) {
    return { used, limit: null, left: null };
  }
  return {
    used,
    limit: coupon.maxRedemptions,
    // The server already clamps it; clamping again costs nothing and keeps a
    // "-1 left" off the screen whatever answers.
    left: Math.max(0, coupon.usesLeft ?? coupon.maxRedemptions - used),
  };
}

/** The Canary days a coupon is valid between, open on a side that has no date. */
export function validityLabel(
  coupon: Pick<CouponView, "startsAt" | "endsAt">,
): { from: string | null; to: string | null } {
  return {
    from: coupon.startsAt ? canaryDayOf(coupon.startsAt) || null : null,
    to: coupon.endsAt ? canaryDayOf(coupon.endsAt) || null : null,
  };
}

/**
 * Whether a coupon's dates say it does not work NOW: it has not started, or it
 * has ended (null when they let it work, or it has no dates). Asked of the
 * rules' own `isCouponLive`, once with only the start and once with only the
 * end, so the list says "expired" exactly when the judge would refuse it for
 * the date, including a date that cannot be read (which is never "live"). The
 * switch and the uses are other chips' business.
 */
export function validityState(
  coupon: Pick<CouponView, "startsAt" | "endsAt">,
  now: Date,
): "not_started" | "expired" | null {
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
  return null;
}

/** What «Filtros» asks of the list; an absent or empty one asks nothing. */
export type CouponFilters = Partial<Record<"state" | "dates" | "who", string>>;

/** The coupons that answer every filter in use, in the order they came. */
export function filterCoupons<
  C extends Pick<
    CouponView,
    "active" | "startsAt" | "endsAt" | "eligibilityKey"
  >,
>(coupons: C[], { state, dates, who }: CouponFilters, now: Date): C[] {
  return coupons.filter(
    (coupon) =>
      (!state || (coupon.active ? "on" : "off") === state) &&
      (!dates || (validityState(coupon, now) ?? "live") === dates) &&
      (!who || coupon.eligibilityKey === who),
  );
}

// ── The uses of one coupon ──────────────────────────────────────────────

/**
 * What a failed read means for the screen. `too_large` is a table longer than
 * one read holds: trying again will not help, so the screen says so and
 * offers no retry. Anything else (the network, a deadline, a session that
 * lapsed) can pass, and is offered again.
 */
export function readFailureKind(error: string): "retry" | "too_large" {
  return error === "too_large" ? "too_large" : "retry";
}

/**
 * Whether the code is locked: the server refuses to change it once ANY use
 * exists, a cancelled booking's included, so any row of the uses locks it (not
 * only the live ones the list counts). When the uses could not be read
 * (`uses === null`) nothing is locked here and the save's own answer decides.
 */
export function codeIsLocked(
  coupon: Pick<CouponView, "uses"> | null,
  uses: CouponUse[] | null,
): boolean {
  if (coupon && coupon.uses > 0) return true;
  return uses !== null && uses.length > 0;
}
