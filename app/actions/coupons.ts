"use server";

import {
  getCouponCore,
  listCouponsCore,
  listCouponUsesCore,
  type CouponListReply,
  type CouponReply,
  type CouponUsesReply,
} from "@/lib/coupons/read";
import { dropPromoModalCache } from "@/lib/promo/refresh";
import {
  saveCouponCore,
  setCouponActiveCore,
  type CouponActiveReply,
  type CouponSaveReply,
} from "@/lib/coupons/save";

/**
 * The administrator's side of discount coupons: create, edit, switch on or
 * off, list, read one and read its uses.
 *
 * Administrators only, and the rules are in `app/lib/coupons/` (who may ask,
 * which fields, the checks that need the database, an answer within eight
 * seconds whatever the database does). These are public endpoints like every
 * Server Action: the access token is checked on the server, never taken on the
 * browser's word, and an anonymous caller, a staff member, a partner and a
 * client all get the same `forbidden`.
 *
 * A module of actions exports ONLY async functions (a type or a constant
 * exported from here crashes at run time, and the build does not notice): the
 * shapes of the answers are in `@/lib/coupons/save` and `@/lib/coupons/read`.
 *
 * THERE IS NO DELETE, on purpose. A coupon that was used is history (its
 * redemptions point at it) and one that was not is switched off like any
 * other: `setCouponActive`. `coupons-writes.test.ts` fails if anything deletes
 * from the table, or if an action here is named like a deletion.
 *
 * Never throw and never return the database's text: every failure is a key the
 * screen translates.
 *
 * THE PROMOTIONAL WINDOW IS TOLD. The window announces a coupon by its code
 * and is served from a cache under the tag `promo-modal` (`app/lib/promo/`).
 * Creating, editing or switching a coupon can change whether the window may
 * show it (a coupon switched off must stop being announced at once, one just
 * created may be the one the window already names), so every write whose
 * outcome says `written` (the row was written, or a write was begun and nobody
 * knows how it ended) drops the tag in the same call, with `updateTag`, as
 * `app/actions/session-types.ts` does for its prices. A refusal never does,
 * and a tag that cannot be dropped never turns a saved coupon into an error
 * (`dropPromoModalCache`).
 */

/** Creates a coupon. The answer carries its id and its code in capitals. */
export async function createCoupon(
  accessToken: string | null,
  input: unknown,
): Promise<CouponSaveReply> {
  const { reply, written } = await saveCouponCore(
    accessToken,
    { mode: "create" },
    input,
  );
  if (written) dropPromoModalCache();
  return reply;
}

/**
 * Edits the coupon with this id with the whole form (the code only while it
 * has no uses). The input may carry `expectedUpdatedAt`, the `updatedAt` the
 * form was opened with (or the one the last save answered): the write then
 * only lands on a coupon that still has it, else the answer is `stale`. The
 * form's `active` is ignored on an edit: only `setCouponActive` switches.
 */
export async function updateCoupon(
  accessToken: string | null,
  couponId: string,
  input: unknown,
): Promise<CouponSaveReply> {
  const { reply, written } = await saveCouponCore(
    accessToken,
    { mode: "update", id: couponId },
    input,
  );
  if (written) dropPromoModalCache();
  return reply;
}

/** Switches a coupon on or off: writes the switch and nothing else. */
export async function setCouponActive(
  accessToken: string | null,
  couponId: string,
  active: boolean,
): Promise<CouponActiveReply> {
  const { reply, written } = await setCouponActiveCore(
    accessToken,
    couponId,
    active,
  );
  if (written) dropPromoModalCache();
  return reply;
}

/** Every coupon with its live uses and a warning when its segment is gone. */
export async function listCoupons(
  accessToken: string | null,
): Promise<CouponListReply> {
  return listCouponsCore(accessToken);
}

/** One coupon, in the shape the edit form takes back. */
export async function getCoupon(
  accessToken: string | null,
  couponId: string,
): Promise<CouponReply> {
  return getCouponCore(accessToken, couponId);
}

/**
 * The uses of a coupon, newest first, 500 at most (`truncated` says there were
 * more), with `totals` over ALL its live uses.
 */
export async function listCouponUses(
  accessToken: string | null,
  couponId: string,
): Promise<CouponUsesReply> {
  return listCouponUsesCore(accessToken, couponId);
}
