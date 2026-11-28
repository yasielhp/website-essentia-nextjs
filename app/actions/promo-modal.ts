"use server";

import { dropPromoModalCache } from "@/lib/promo/refresh";
import { readPromoModalForAdmin, type PromoAdminReply } from "@/lib/promo/read";
import { savePromoModalCore, type PromoSaveReply } from "@/lib/promo/save";

/**
 * The administrator's side of the promotional window (the modal shown to
 * visitors): read what the page edits, and save it.
 *
 * Administrators only, and the rules are in `app/lib/promo/` (who may ask,
 * which fields, plain text only, the coupon must exist, an answer within eight
 * seconds whatever the database does). These are public endpoints like every
 * Server Action: the access token is checked on the server, never taken on the
 * browser's word, and an anonymous caller, a staff member, a partner and a
 * client all get the same `forbidden`.
 *
 * A module of actions exports ONLY async functions (a type or a constant
 * exported from here crashes at run time, and the build does not notice): the
 * shapes of the answers are in `@/lib/promo/read` and `@/lib/promo/save`.
 *
 * The public site is told after every write that landed, or may have (an
 * answer of `timeout` after the write was begun): the window is served from a
 * cache under the tag `promo-modal`, dropped here. A refusal never drops it.
 * Never throws and never returns the database's text.
 */

/** The window as the page edits it, with the version a save must name. */
export async function getPromoModal(
  accessToken: string | null,
): Promise<PromoAdminReply> {
  return readPromoModalForAdmin(accessToken);
}

/**
 * Saves the window with the whole form. The input MUST carry
 * `expectedUpdatedAt`, the `updatedAt` the page was opened with (or the one the
 * last save answered), or `null` when it saw no setting yet: the write then
 * only lands on that version, else the answer is `stale`. An input without the
 * key is `invalid`: a caller does not get to skip the guard by omitting it.
 */
export async function savePromoModal(
  accessToken: string | null,
  input: unknown,
): Promise<PromoSaveReply> {
  // `requireVersion`: this door is the browser's, and the browser may not
  // choose to be unguarded by leaving the key out.
  const { reply, written } = await savePromoModalCore(accessToken, input, {
    requireVersion: true,
  });
  if (written) dropPromoModalCache();
  return reply;
}
