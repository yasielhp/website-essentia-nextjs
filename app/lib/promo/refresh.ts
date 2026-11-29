import { updateTag } from "next/cache";
import { PROMO_MODAL_TAG } from "./constants";

/**
 * Drops the cache of the welcome windows, so the next visit reads them again
 * instead of the snapshot held for a minute. Called from a Server Action,
 * the only place `updateTag` may be called (it expires the tag at once, so the
 * very next visit waits for the new window instead of being served the old one
 * once more), by every write that can change what the window may say:
 *
 *  - every write of a window: create, edit, switch, delete
 *    (`app/actions/promo-modal.ts`);
 *  - creating, editing or switching a coupon (`app/actions/coupons.ts`): a
 *    coupon that is switched off, edited or used up must stop being announced
 *    now, and one that starts working may start being.
 *
 * It never throws, as `refreshTierPrices` in `app/actions/session-types.ts`
 * does not: if the tag cannot be dropped the write stands, the failure is
 * logged, and the site catches up when its cache expires on its own.
 */
export function dropPromoModalCache(): void {
  try {
    updateTag(PROMO_MODAL_TAG);
  } catch (error) {
    // The write stands; the site catches up when the cache expires. It is
    // said, so a tag that stopped being droppable (called from where it may not
    // be, a renamed API) is not found out a minute later by a visitor: the
    // message only, which carries nothing but what Next says about itself.
    console.error(
      "[promo] could not drop the cache:",
      error instanceof Error ? error.message : String(error),
    );
  }
}
