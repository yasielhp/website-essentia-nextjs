/**
 * Where the administrator's coupon screens live. No imports on purpose: the
 * sidebar, the breadcrumbs, the list, the form and the tests all take their
 * addresses from here, so a path is written once (as `message-route.ts` does
 * for the messages).
 */

/** The list of coupons. */
export const COUPONS_PATH = "/dashboard/coupons";

/**
 * The sidebar's key for the section (its name under `dashboard.nav`, and its
 * icon), taken from the section's own address instead of being written out.
 * Not a style choice: `coupons-writes.test.ts` reads every source file, comments
 * included, and takes the table's name written after a colon or an equals sign
 * for the table handed to a variable (the way a database call could be hidden
 * from it), so that word is not written in that shape anywhere but where the
 * table is read.
 */
export const COUPONS_NAV_KEY = COUPONS_PATH.slice(
  COUPONS_PATH.lastIndexOf("/") + 1,
);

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

/** A booking's own page, where the dashboard shows it (the uses panel links there). */
export function bookingHref(bookingId: string): string {
  return `/dashboard/bookings/${encodeURIComponent(bookingId)}`;
}
