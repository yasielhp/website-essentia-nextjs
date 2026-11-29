import { getAdminClient } from "@/lib/insforge-admin";
import { bookingIdSchema } from "@/lib/bookings/booking-access";
import type { BookingCouponView } from "./booking-coupon-line";
import { isLiveBookingStatus } from "./live-use";

/**
 * The coupon of ONE booking, for the booking page of the dashboard. SERVER
 * ONLY (the service key), and never reachable from the browser: the screen
 * asks through `app/actions/booking-coupon-view.ts`, whose door decides who
 * may see which booking BEFORE this runs (`bookingAccess`: admin and staff any
 * booking, a partner only her own). This module trusts its caller on that and
 * on nothing else.
 *
 * It reads the USE (`coupon_redemptions`, by `booking_id`), not
 * `bookings.coupon_id`. The column only says which coupon the client chose; the
 * discount is given only when a use was reserved, that is, when an order
 * priced with the coupon exists (the checkout reserves the use when it opens
 * the order). A booking with a coupon chosen and no use has no discount, so the
 * page shows nothing about it.
 *
 * `live` is `isLiveBookingStatus` (`live-use.ts`), the one predicate of "this
 * use counts": everything but a cancelled booking, and a booking nobody can
 * see counts too, as in the judge and in the lock.
 *
 * NEVER AN ERROR ON THE PAGE. Anything that goes wrong answers `null`, and the
 * page is then the one it always was: a database without the coupons migration
 * (the table does not exist; the live one has it since 2026-11-28, so that is
 * only a rolled-back or another database), a database error, a client that
 * throws, no answer within the deadline, a row whose amounts the database's own
 * CHECK would never have allowed. The missing table is said nowhere (it would
 * be a line in the log on every visit to a booking of such a database); every
 * other failure is logged.
 *
 * The deadline matters because Next runs a page's server actions one at a
 * time: a read that hung would hold up the history and the refund card that
 * the same page asks for.
 *
 * The query is ONE literal chain on purpose: `coupons-writes.test.ts` reads the
 * source for writes to this table and for a builder kept in a variable.
 */

/** How long the page waits for this read at most. */
export const BOOKING_COUPON_DEADLINE_MS = 4_000;

type Db = ReturnType<typeof getAdminClient>["database"];

type StoredUse = {
  code: unknown;
  list_cents: unknown;
  discount_cents: unknown;
  final_cents: unknown;
  /** The booking embedded: one object, an array, or nothing. */
  bookings?: { status: string | null } | { status: string | null }[] | null;
};

const whole = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value);

/**
 * One stored use as the page shows it, or null when it cannot be trusted:
 * the table's CHECK says `discount > 0`, `final >= 100` and `list = discount +
 * final`, so a row that breaks them is somebody's edit by hand and showing it
 * would put a wrong sum on the screen.
 */
export function bookingCouponOf(
  row: StoredUse | null,
): BookingCouponView | null {
  if (!row) return null;
  const { code, list_cents: list, discount_cents: discount } = row;
  const final = row.final_cents;
  if (typeof code !== "string" || code.trim() === "") return null;
  if (!whole(list) || !whole(discount) || !whole(final)) return null;
  if (discount <= 0 || final <= 0 || list !== discount + final) return null;
  const booking = Array.isArray(row.bookings) ? row.bookings[0] : row.bookings;
  return {
    code,
    listCents: list,
    discountCents: discount,
    finalCents: final,
    live: isLiveBookingStatus(booking?.status),
  };
}

/** The table is not there (before the migration), as PostgREST and Postgres say it. */
const isMissingTable = (error: unknown): boolean => {
  const { code, message } = (error ?? {}) as {
    code?: unknown;
    message?: unknown;
  };
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    (typeof message === "string" &&
      /does not exist|could not find the table/i.test(message))
  );
};

const LATE = Symbol("late");

export async function readBookingCoupon(
  bookingId: string,
  {
    db,
    deadlineMs = BOOKING_COUPON_DEADLINE_MS,
  }: { db?: Db; deadlineMs?: number } = {},
): Promise<BookingCouponView | null> {
  if (!bookingIdSchema.safeParse(bookingId).success) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const client = db ?? getAdminClient().database;
    const late = new Promise<typeof LATE>((resolve) => {
      timer = setTimeout(() => resolve(LATE), deadlineMs);
    });
    // `settled` never rejects, so a query left behind at the deadline cannot
    // become an unhandled rejection later.
    const settled = Promise.resolve(
      client
        .from("coupon_redemptions")
        .select(
          "code, list_cents, discount_cents, final_cents, bookings(status)",
        )
        .eq("booking_id", bookingId)
        .maybeSingle(),
    ).then(
      (answer) => ({ answer }),
      (thrown: unknown) => ({ thrown }),
    );
    const outcome = await Promise.race([settled, late]);
    if (outcome === LATE) {
      console.error("[bookingCoupon] no answer in time");
      return null;
    }
    if ("thrown" in outcome) {
      console.error("[bookingCoupon] the read threw", outcome.thrown);
      return null;
    }
    const { data, error } = outcome.answer as {
      data: unknown;
      error: unknown;
    };
    if (error) {
      if (!isMissingTable(error)) {
        console.error("[bookingCoupon] could not read the use", error);
      }
      return null;
    }
    return bookingCouponOf((data as StoredUse | null) ?? null);
  } catch (error) {
    console.error("[bookingCoupon] could not read the use", error);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
