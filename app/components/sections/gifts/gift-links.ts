import { getPathname } from "../../../../i18n/navigation";

/**
 * Where the gifts page lives, and what its address can say.
 *
 * ONE place spells the page's address in each language (`/gifts`, `/es/regalos`):
 * `Button` and `Link` here are the plain `next/link`, which does not translate
 * a path, so every link to the page is built with this and nothing is typed by
 * hand. `routing.pathnames["/gifts"]` is the source and a test pins it.
 *
 * Browser-safe: no server module, and no switch (`giftsShown()` reads an
 * environment variable the browser does not have; the server decides and hands
 * the answer down).
 */

type Locale = "en" | "es";

/**
 * The query a treatment is preselected with, the booking page's own words
 * (`?service=manual-therapies&treatment=espira`), so the address can be read in
 * the analytics (the owner's, 2026-12-25).
 */
export const GIFT_SERVICE_PARAM = "service";
export const GIFT_TREATMENT_PARAM = "treatment";

/** What it was before, `?tier=<session type id>`: links out there still work. */
export const GIFT_TIER_PARAM = "tier";

/** A treatment as the address names it. */
export type GiftChoice = { serviceId: string; slug: string };

/** The query the bank's return carries: `?gift=thanks` or `?gift=cancelled`. */
export const GIFT_RESULT_PARAM = "gift";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Whether a value is shaped like a session type's id. */
export function isTierId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/** The localized path of the gifts page (`/gifts`, `/es/regalos`). */
export function giftsPath(locale: Locale): string {
  return getPathname({ locale, href: "/gifts" });
}

/**
 * The address of the gifts page, with a treatment preselected when it is given
 * and its two words are shaped like the site's. Anything else is left off, so a
 * link can never carry a value the page would have to distrust.
 */
export function giftsHref(locale: Locale, choice?: GiftChoice | null): string {
  const path = giftsPath(locale);
  return choice && SLUG.test(choice.serviceId) && SLUG.test(choice.slug)
    ? `${path}?${GIFT_SERVICE_PARAM}=${choice.serviceId}&${GIFT_TREATMENT_PARAM}=${choice.slug}`
    : path;
}

/** The two notices the page can show on the way back from the bank. */
export type GiftNotice = "thanks" | "cancelled";

/**
 * What `?gift=` says. Only the two words the checkout's return addresses carry
 * count; anything else (or a repeated key, which a framework hands over as a
 * list) is no notice.
 */
export function noticeFromSearch(value: unknown): GiftNotice | null {
  return value === "thanks" || value === "cancelled" ? value : null;
}

/**
 * The treatment the address preselects, always one of those on offer: the one
 * its service and its name point to, or the one an old link's `?tier=` does. A
 * treatment that is not giftable (switched off, hidden, unknown) is never
 * selected on the strength of the address alone, nor is one of two that answer
 * to the same words.
 */
export function tierFromSearch(
  search: Record<string, unknown>,
  offered: readonly ({ tierId: string } & GiftChoice)[],
): string | null {
  const service = search[GIFT_SERVICE_PARAM];
  const treatment = search[GIFT_TREATMENT_PARAM];
  const old = search[GIFT_TIER_PARAM];
  const found = offered.filter((item) =>
    typeof treatment === "string"
      ? item.serviceId === service && item.slug === treatment
      : isTierId(old) && item.tierId === old,
  );
  return found.length === 1 ? found[0]!.tierId : null;
}
