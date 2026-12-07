import { getAppUrl } from "@/lib/env";

/**
 * Where a client lands after the bank: the gifts page of her language, with
 * `?gift=thanks` (paid) or `?gift=cancelled` (cancelled or refused). The page
 * reads `searchParams.gift` and shows a thank-you or a notice.
 *
 * The paths are the page's own (`/gifts`, and `/es/regalos` in Spanish): kept
 * here as text so the checkout does not depend on the page's routing entry.
 */
export type GiftLocale = "es" | "en";

const PATH: Record<GiftLocale, string> = {
  en: "/gifts",
  es: "/es/regalos",
};

/** The gifts page of a language, as a path (no host, no query). */
export function giftsPath(locale: GiftLocale): string {
  return PATH[locale];
}

/** The two addresses Redsys sends the client back to. */
export function giftReturnUrls(
  locale: GiftLocale,
  appUrl: string = getAppUrl(),
): { success: string; cancel: string } {
  const base = `${appUrl.replace(/\/+$/, "")}${giftsPath(locale)}`;
  return { success: `${base}?gift=thanks`, cancel: `${base}?gift=cancelled` };
}
