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

/** The query a treatment is preselected with: `?tier=<session type id>`. */
export const GIFT_TIER_PARAM = "tier";

/** The query the bank's return carries: `?gift=thanks` or `?gift=cancelled`. */
export const GIFT_RESULT_PARAM = "gift";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
 * and shaped like an id. Anything else is left off, so a link can never carry
 * a value the page would have to distrust.
 */
export function giftsHref(locale: Locale, tierId?: string | null): string {
  const path = giftsPath(locale);
  return isTierId(tierId)
    ? `${path}?${GIFT_TIER_PARAM}=${encodeURIComponent(tierId)}`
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
 * The treatment `?tier=` preselects: the value when it is shaped like an id AND
 * is one of the treatments on offer, else nothing. A tier that is not giftable
 * (switched off, hidden, unknown) is never selected on the strength of the
 * address alone.
 */
export function tierFromSearch(
  value: unknown,
  offered: readonly { tierId: string }[],
): string | null {
  if (!isTierId(value)) return null;
  return offered.some((item) => item.tierId === value) ? value : null;
}
