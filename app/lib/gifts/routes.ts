/**
 * Where the team's gift card screens live. No imports on purpose: the list,
 * the form and the breadcrumbs take their addresses from here, so a path is
 * written once (as `app/lib/coupons/routes.ts` does for the coupons).
 */

/** The list of gift cards. */
export const GIFTS_PATH = "/dashboard/gifts";

/** The page where the team makes a card that was paid at the centre. */
export function newGiftHref(): string {
  return `${GIFTS_PATH}/new`;
}

/** One card's page. */
export function giftHref(id: string): string {
  return `${GIFTS_PATH}/${id}`;
}
