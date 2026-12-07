import { unstable_cache } from "next/cache";
import { PROMO_MODAL_TAG } from "@/lib/promo/constants";
import { PROMO_REVALIDATE_SECONDS } from "@/lib/promo/public";
import { loadPromoSnapshot } from "@/lib/promo/public-load";

/**
 * The windows that are on and their coupons' facts, KEPT a minute in the data
 * cache under the tag `promo-modal` (which saving a window and every change of
 * a coupon drop). The public route answers from it, and so does the door that
 * takes an address for a capture window: the two must read the SAME snapshot
 * so the window an address is for is the window the visitor was shown.
 *
 * The function THROWS when it cannot read, and `unstable_cache` stores nothing
 * when it throws: a blink of the database is never kept as an "off". The key
 * names the shape (`windows`), so an older build's snapshot is never read as a
 * list. SERVER ONLY.
 */
export const keptPromoSnapshot = unstable_cache(
  () => loadPromoSnapshot(),
  ["promo-modal", "windows"],
  { revalidate: PROMO_REVALIDATE_SECONDS, tags: [PROMO_MODAL_TAG] },
);
