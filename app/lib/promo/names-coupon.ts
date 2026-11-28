import type { AdminCall, DbAnswer } from "@/lib/coupons/admin-call";
import { normalizeCouponCode } from "@/lib/coupons/rules";
import { PROMO_SETTING_KEY } from "./constants";
import { parsePromoModal } from "./schema";

/**
 * Whether the SAVED promotional window names this coupon, by its code. SERVER
 * ONLY, and for the coupon's own save: it is handed the call the administrator's
 * door made (`call`: the role was asked, one clock runs, the client is the
 * door's), never a client of its own.
 *
 * Why it exists. The window names its coupon by CODE (the public route and the
 * checkout both look a coupon up by it), and a coupon's code can change until
 * its first use. Rename the coupon the window announces and the window names
 * nothing: the public route finds no coupon, and a window with no coupon to
 * announce is not shown. Nobody is told; the promotion just stops. So the
 * coupon's save asks first and REFUSES to change a code the window uses
 * (`code_in_window`): the administrator changes the window first.
 *
 * The window counts whether it is switched on or not: one that is prepared for
 * later and names the code would break the day it is switched on.
 *
 * NEVER THROWS. A read that fails must not be what stops somebody from editing
 * a coupon, so an error the database answers, a client that throws and a value
 * that is not a window (the public side reads that as a window that is off,
 * and so does this) all mean "it does not name it", and the first two are
 * logged. A call that has run out of time throws nothing here either: the step
 * that follows in the save asks the same clock, which has run out, and ends
 * the call before anything is written.
 */
export async function windowNamesCoupon(
  call: AdminCall,
  code: string,
): Promise<boolean> {
  const wanted = normalizeCouponCode(code) ?? code;
  try {
    const { data, error } = (await call.run(
      "read the promotional window",
      call.db
        .from("app_settings")
        .select("value")
        .eq("key", PROMO_SETTING_KEY)
        .maybeSingle(),
    )) as DbAnswer;
    if (error) {
      console.error(
        "[promo] could not tell if the window names a coupon:",
        error,
      );
      return false;
    }
    const setting = parsePromoModal((data as { value: unknown } | null)?.value);
    return setting !== null && setting.couponCode === wanted;
  } catch (error) {
    console.error(
      "[promo] could not tell if the window names a coupon:",
      error,
    );
    return false;
  }
}
