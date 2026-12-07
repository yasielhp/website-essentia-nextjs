import { GIFTS_ON_SALE } from "@/constants/gifts";

/**
 * TEMPORARY STUB of the gift contract (track T4a owns the real file).
 *
 * SERVER ONLY: `process.env.VERCEL_ENV` does not exist in the browser, so a
 * client module that called `giftsShown()` would see "not production" and
 * show the pages everywhere. The server decides and hands the answer down.
 */

/** Whether a gift can be bought (the checkout answers 404 while it cannot). */
export function giftsOnSale(): boolean {
  return GIFTS_ON_SALE;
}

/** Whether the gift pages are drawn: on sale, or anywhere but production. */
export function giftsShown(): boolean {
  return GIFTS_ON_SALE || process.env.VERCEL_ENV !== "production";
}
