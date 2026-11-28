import { discountLabel, type DiscountLabel } from "@/lib/coupons/list-view";
import type { CouponView } from "@/lib/coupons/read";
import { couponWarningOf, type PromoCouponWarning } from "./coupon-warning";
import type { CouponsKnown } from "./form-warnings";

/**
 * What the page's coupon picker offers, decided apart from the markup: the
 * coupons that exist (each with what it takes off and whether it would work
 * today), and ALWAYS the coupon the window names now.
 *
 * That last part is the point of this function. The picker's value is the
 * form's, never one of the options: if the saved code were offered only when
 * the list has it, a list still loading or one that failed would leave a
 * `<select>` holding a value it has no option for, which a browser draws as the
 * first option ("no coupon") while the form still says the code, and the next
 * save would be of something other than what is on screen. So the code in the
 * form is always an option, listed or not, and `listed` says which.
 */

export type CouponOption = {
  code: string;
  /** What it takes off; null when the coupon is not in the list (nothing is known of it). */
  discount: DiscountLabel | null;
  /** Why it would not work now; null when it would, or when nothing is known. */
  warning: PromoCouponWarning | null;
  /** The list holds this coupon. */
  listed: boolean;
};

type Listed = Pick<
  CouponView,
  | "code"
  | "active"
  | "startsAt"
  | "endsAt"
  | "usesLeft"
  | "discountType"
  | "discountValue"
>;

export function couponOptions(
  coupons: CouponsKnown,
  selected: string,
  now: Date,
): CouponOption[] {
  const options: CouponOption[] = [];
  const list: Listed[] = coupons.status === "ready" ? coupons.coupons : [];
  for (const coupon of list) {
    options.push({
      code: coupon.code,
      discount: discountLabel(coupon),
      warning: couponWarningOf(coupon, now),
      listed: true,
    });
  }
  const code = selected.trim().toUpperCase();
  if (code !== "" && !options.some((option) => option.code === code)) {
    options.push({ code, discount: null, warning: null, listed: false });
  }
  return options;
}
