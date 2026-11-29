/**
 * Where the welcome windows are configured: pages of SETTINGS, not of Coupons
 * (the owner's decision of 2026-11-28: a window is a setting of the site that
 * may name a coupon, and nothing about a coupon). There are several windows
 * since 2026-11-29: their list is a TABLE inside the Settings card, and each
 * window, and a new one, has a page of its own a step out of it. No imports on
 * purpose: the pages' links, the breadcrumbs, the settings card and the tests
 * all take the addresses from here, so a path is written once (as
 * `coupons/routes.ts` and `messages/message-route.ts` do).
 */

/**
 * The folder the windows' pages live in. The bare address is no page of its
 * own any more (the list is the card): it sends to the card.
 */
export const WELCOME_WINDOW_PATH = "/dashboard/settings/welcome-window";

/**
 * The id of the windows' card on the Settings page (`SettingsCard` writes
 * `settings-<id>`, and the card's id is `welcome-window`). Every page of a
 * window leads back to that card, as the messages and the WhatsApp templates
 * do.
 */
export const WELCOME_WINDOW_ANCHOR = "settings-welcome-window";

/** The segment of the page that creates a window (a fixed word, beside the ids). */
export const NEW_WELCOME_WINDOW_SEGMENT = "new";

/** The page that creates a window. */
export function newWelcomeWindowHref(): string {
  return `${WELCOME_WINDOW_PATH}/${NEW_WELCOME_WINDOW_SEGMENT}`;
}

/**
 * One window's page (its form). The id is encoded: it comes from a database
 * row today, but a link built from anything else must not be able to leave
 * the folder.
 */
export function welcomeWindowHref(id: string): string {
  return `${WELCOME_WINDOW_PATH}/${encodeURIComponent(id)}`;
}

/** Settings, at the windows' card: where every page of a window leads back to. */
export function welcomeWindowCardHref(): string {
  return `/dashboard/settings#${WELCOME_WINDOW_ANCHOR}`;
}
