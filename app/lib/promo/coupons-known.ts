import type { CouponListReply } from "@/lib/coupons/read";
import type { CouponsKnown } from "./form-warnings";

/**
 * What the page knows of the coupons after asking for them: the list (the
 * administrator's own read, `listCoupons`), or that it could not be read. A
 * list that failed is a failure and never an empty list: "no coupons" would
 * read as every code being unknown.
 */
export function couponsKnownFrom(reply: CouponListReply): CouponsKnown {
  // Whatever answered is checked, not trusted: an answer that is not the list
  // is a failure, never an empty list.
  return reply?.ok === true && Array.isArray(reply.coupons)
    ? { status: "ready", coupons: reply.coupons }
    : { status: "failed" };
}
