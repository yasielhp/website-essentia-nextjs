/**
 * Where the promotional (welcome) window is configured: a page of SETTINGS, not
 * of Coupons (the owner's decision of 2026-11-28: the window is a setting of
 * the site that may name a coupon, and nothing about a coupon). No imports on
 * purpose: the page's links, the breadcrumbs, the settings card and the tests
 * all take the address from here, so a path is written once (as
 * `coupons/routes.ts` and `messages/message-route.ts` do).
 */

/** The page that configures the window. */
export const WELCOME_WINDOW_PATH = "/dashboard/settings/welcome-window";

/**
 * The id of the window's card on the Settings page (`SettingsCard` writes
 * `settings-<id>`, and the card's id is `welcome-window`). The page's crumb
 * leads back to that card, as the messages and the WhatsApp templates do.
 */
export const WELCOME_WINDOW_ANCHOR = "settings-welcome-window";

/** The page of the window's configuration. */
export function welcomeWindowHref(): string {
  return WELCOME_WINDOW_PATH;
}

/** Settings, at the window's card: where the crumb of its page leads back to. */
export function welcomeWindowCardHref(): string {
  return `/dashboard/settings#${WELCOME_WINDOW_ANCHOR}`;
}
