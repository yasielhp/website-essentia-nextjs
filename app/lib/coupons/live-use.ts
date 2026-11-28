/**
 * The one predicate of a coupon's uses, said once: a use counts while its
 * booking is NOT cancelled. Every status but `cancelled` counts (draft,
 * pending, confirmed, completed, no-show...), and so does a booking nobody can
 * see (its status is unknown, and the doubt goes against the coupon).
 *
 * Three places decide on it and they must agree, because what the dashboard
 * shows (`read.ts`) is what the judge (`validate.ts`) and the lock
 * (`reserve_coupon`, in SQL: `b.status <> 'cancelled'`) go by:
 *
 *  - the SQL function, in `insforge/migrations/20261128_coupons.sql`;
 *  - the judge, `validate.ts` (`booking?.status !== "cancelled"`);
 *  - the dashboard, `read.ts`, through this function.
 *
 * `live-use.test.ts` pins all three together by their text and by what they
 * answer for every status, so changing one fails there until the others
 * follow. `validate.ts` is not edited to import this: it was reviewed apart,
 * and its line is pinned by that test instead.
 */
export function isLiveBookingStatus(
  status: string | null | undefined,
): boolean {
  return status !== "cancelled";
}
