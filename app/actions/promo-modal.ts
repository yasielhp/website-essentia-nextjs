"use server";

import { dropPromoModalCache } from "@/lib/promo/refresh";
import {
  getPromoWindowForAdmin,
  listPromoWindowsForAdmin,
  readPromoModalForAdmin,
  type PromoAdminReply,
  type PromoWindowListReply,
  type PromoWindowReply,
} from "@/lib/promo/read";
import {
  createPromoWindowCore,
  deletePromoWindowCore,
  savePromoModalCore,
  setPromoWindowEnabledCore,
  updatePromoWindowCore,
  type PromoSaveReply,
  type PromoWindowDeleteReply,
  type PromoWindowSaveReply,
} from "@/lib/promo/save";

/**
 * The administrator's side of the welcome windows (the modal shown to
 * visitors): the windows of `promo_windows` (list, read one, create, edit,
 * switch, delete) and, until every screen has moved to them, the single window
 * of before (`getPromoModal`, `savePromoModal`).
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

// ── The windows of `promo_windows` ──────────────────────────────────────

/** Every window, newest first; one the schema cannot read is listed with `window: null`. */
export async function listPromoWindows(
  accessToken: string | null,
): Promise<PromoWindowListReply> {
  return listPromoWindowsForAdmin(accessToken);
}

/** One window, with the version a save of it must name; an unknown id is `not_found`. */
export async function getPromoWindow(
  accessToken: string | null,
  id: unknown,
): Promise<PromoWindowReply> {
  return getPromoWindowForAdmin(accessToken, id);
}

/** Creates a window from the whole form; the answer carries its new id and version. */
export async function createPromoWindow(
  accessToken: string | null,
  input: unknown,
): Promise<PromoWindowSaveReply> {
  const { reply, written } = await createPromoWindowCore(accessToken, input);
  if (written) dropPromoModalCache();
  return reply;
}

/**
 * Edits a window with the whole form, `{ id, expectedUpdatedAt, ...form }`:
 * the write lands only on the version the page was shown, else `stale`.
 */
export async function updatePromoWindow(
  accessToken: string | null,
  input: unknown,
): Promise<PromoWindowSaveReply> {
  const { reply, written } = await updatePromoWindowCore(accessToken, input);
  if (written) dropPromoModalCache();
  return reply;
}

/** Switches a window on or off, `{ id, enabled }`; switching on is refused when it would overlap another. */
export async function setPromoWindowEnabled(
  accessToken: string | null,
  input: unknown,
): Promise<PromoWindowSaveReply> {
  const { reply, written } = await setPromoWindowEnabledCore(
    accessToken,
    input,
  );
  if (written) dropPromoModalCache();
  return reply;
}

/** Deletes a window, `{ id }`. */
export async function deletePromoWindow(
  accessToken: string | null,
  input: unknown,
): Promise<PromoWindowDeleteReply> {
  const { reply, written } = await deletePromoWindowCore(accessToken, input);
  if (written) dropPromoModalCache();
  return reply;
}
