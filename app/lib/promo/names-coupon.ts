import type { AdminCall, DbAnswer } from "@/lib/coupons/admin-call";
import { normalizeCouponCode } from "@/lib/coupons/rules";

/**
 * Whether ANY saved welcome window (a row of `promo_windows`) names this coupon,
 * by its code. SERVER ONLY, and for the coupon's own save: it is handed the call
 * the administrator's door made (`call`: the role was asked, one clock runs, the
 * client is the door's), never a client of its own.
 *
 * Why it exists. A window names its coupon by CODE (the public route and the
 * checkout both look a coupon up by it), and a coupon's code can change until
 * its first use. Rename the coupon a window announces and the window names
 * nothing: the public route finds no coupon, and a window with no coupon to
 * announce is not shown. Nobody is told; the promotion just stops. So the
 * coupon's save asks first and REFUSES to change a code a window uses
 * (`code_in_window`): the administrator changes the window first.
 *
 * Every window counts, switched on or not, and ended or not: one prepared for
 * later and naming the code would break the day it is switched on, and one
 * that is over can be given new dates. It is ONE read (`select id ... limit
 * 1`): whether a row names it, not which.
 *
 * NEVER THROWS. A read that fails must not be what stops somebody from editing
 * a coupon, so an error the database answers and a client that throws both
 * mean "no window names it", and are logged. A call that has run out of time
 * throws nothing here either: the step that follows in the save asks the same
 * clock, which has run out, and ends the call before anything is written.
 */
export async function windowNamesCoupon(
  call: AdminCall,
  code: string,
): Promise<boolean> {
  const wanted = normalizeCouponCode(code) ?? code;
  try {
    const { data, error } = (await call.run(
      "read the welcome windows",
      call.db
        .from("promo_windows")
        .select("id")
        .eq("coupon_code", wanted)
        .limit(1),
    )) as DbAnswer;
    if (error) {
      console.error(
        "[promo] could not tell if a window names a coupon:",
        error,
      );
      return false;
    }
    return Array.isArray(data) ? data.length > 0 : data != null;
  } catch (error) {
    console.error("[promo] could not tell if a window names a coupon:", error);
    return false;
  }
}
