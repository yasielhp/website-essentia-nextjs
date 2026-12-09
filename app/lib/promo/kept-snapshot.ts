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
 * names the shape, so no build ever reads a snapshot another build kept:
 * `windows` (a list, not the single window's `snapshot`), and `v2` since the
 * windows that ask for an address. A build from before them would read a
 * capture window kept by this one as a BUTTON window and put its code in the
 * public reply; with its own key (`["promo-modal", "windows"]`) a rollback
 * reads the table afresh, where its strict schema skips a capture row. Change
 * the key again whenever a kept snapshot could mean something else to another
 * build. SERVER ONLY.
 */
export const keptPromoSnapshot = unstable_cache(
  () => loadPromoSnapshot(),
  ["promo-modal", "windows", "v2"],
  { revalidate: PROMO_REVALIDATE_SECONDS, tags: [PROMO_MODAL_TAG] },
);
