import { GIFTS_ON_SALE } from "@/constants/gifts";

/**
 * Whether a gift card can be BOUGHT. Only the checkout asks this; the webhook,
 * the delivery cron and the dashboard never do (a gift paid before the switch
 * went off must still be recorded and delivered).
 */
export function giftsOnSale(): boolean {
  return GIFTS_ON_SALE;
}

/**
 * Whether the gifts page, its menu entry and its home section are drawn.
 * Production shows them only when the gifts are on sale; development and
 * Vercel previews always do, so the page can be seen and checked while nothing
 * can be bought (`giftsOnSale()` is what the checkout holds to).
 */
export function giftsShown(): boolean {
  return GIFTS_ON_SALE || process.env.VERCEL_ENV !== "production";
}
