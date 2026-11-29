/**
 * Where the administrator's coupon screens live. No imports on purpose: the
 * sidebar, the breadcrumbs, the list, the form and the tests all take their
 * addresses from here, so a path is written once (as `message-route.ts` does
 * for the messages).
 */

/** The list of coupons. */
export const COUPONS_PATH = "/dashboard/coupons";

/** The page of a new coupon. */
export function newCouponHref(): string {
  return `${COUPONS_PATH}/new`;
}

/**
 * One coupon's page (its form and its uses). The id is encoded: it comes from
 * a database row today, but a link built from anything else must not be able
 * to leave the section.
 */
export function couponHref(id: string): string {
  return `${COUPONS_PATH}/${encodeURIComponent(id)}`;
}

/** The saved segments of Campaigns, where a coupon's "who" can be made a segment. */
export const SEGMENTS_PATH = "/dashboard/campaigns/segments";

/** A booking's own page, where the dashboard shows it (the uses panel links there). */
export function bookingHref(bookingId: string): string {
  return `/dashboard/bookings/${encodeURIComponent(bookingId)}`;
}
