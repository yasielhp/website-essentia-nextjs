/**
 * A stand-in for the database function `reserve_coupon`, for tests only:
 * nothing in the app imports this file. It works on the same in-memory tables
 * as `fake-coupon-admin-db.ts` and does what the SQL of
 * `insforge/migrations/20261128_coupons.sql` does, statement by statement, so
 * the checkout's tests see the answers and the row it leaves behind and not
 * only the shape of a call:
 *
 *   - the coupon is not there: `not_found`;
 *   - the booking is not there, not `pending`, its `payment_status` not
 *     `pending` or `failed` (a null counts as not open), or its address is not
 *     the one given (`lower(btrim(...))` on both sides): the function RAISES
 *     (`check_violation`, `23514`) and writes nothing;
 *   - the coupon is off, not started (`now() < starts_at`) or over
 *     (`now() > ends_at`): `inactive`, `not_started`, `expired`;
 *   - the live uses (their booking is not `cancelled`), leaving out this
 *     booking's own: past `max_redemptions` is `exhausted`, past
 *     `max_per_client` for this address is `client_limit`;
 *   - the amounts break the table's CHECK (discount over 0, final at least
 *     100, list = discount + final): it raises the same `23514`;
 *   - otherwise the booking's row is written, REPLACED when it has one, and
 *     the answer is `ok`.
 *
 * What it cannot show is what only the real database does: the lock that
 * serialises two reservations of the last use, the types, and what the SDK
 * hands back for a text-returning function through the proxy (it is a bare
 * string here, as the other callers of such functions read it).
 */

import type { Row, Tables } from "./fake-coupon-admin-db";

export type ReserveCouponArgs = {
  p_coupon_id: string;
  p_booking_id: string;
  p_email: string;
  p_list_cents: number;
  p_discount_cents: number;
  p_final_cents: number;
};

export type ReserveCouponAnswer = {
  data: unknown;
  error: { code?: string; message: string } | null;
};

const tidy = (value: unknown) =>
  String(value ?? "")
    .trim()
    .toLowerCase();

export function reserveCouponStub(
  tables: Tables,
  now: () => Date = () => new Date(),
): (args: ReserveCouponArgs) => ReserveCouponAnswer {
  const said = (word: string): ReserveCouponAnswer => ({
    data: word,
    error: null,
  });
  const raised = (message: string): ReserveCouponAnswer => ({
    data: null,
    error: { code: "23514", message },
  });

  return (args) => {
    const coupons = tables.coupons ?? [];
    const bookings = tables.bookings ?? [];
    const uses = (tables.coupon_redemptions ??= []);

    const coupon = coupons.find((row) => row.id === args.p_coupon_id);
    if (!coupon) return said("not_found");

    const booking = bookings.find((row) => row.id === args.p_booking_id);
    const open =
      booking !== undefined &&
      booking.status === "pending" &&
      ["pending", "failed"].includes(String(booking.payment_status ?? "")) &&
      tidy(booking.email) === tidy(args.p_email);
    if (!booking || !open) {
      return raised(`booking ${args.p_booking_id} is not open for a coupon`);
    }

    if (coupon.active !== true) return said("inactive");
    const at = now().getTime();
    if (coupon.starts_at && at < Date.parse(String(coupon.starts_at))) {
      return said("not_started");
    }
    if (coupon.ends_at && at > Date.parse(String(coupon.ends_at))) {
      return said("expired");
    }

    const live = uses.filter((use) => {
      if (use.coupon_id !== args.p_coupon_id) return false;
      if (use.booking_id === args.p_booking_id) return false;
      const owner = bookings.find((row) => row.id === use.booking_id);
      return owner?.status !== "cancelled";
    });
    if (
      typeof coupon.max_redemptions === "number" &&
      live.length >= coupon.max_redemptions
    ) {
      return said("exhausted");
    }
    const email = tidy(args.p_email);
    const hers = live.filter((use) => use.email === email).length;
    if (hers >= Number(coupon.max_per_client ?? 1)) return said("client_limit");

    if (
      !(args.p_discount_cents > 0) ||
      !(args.p_final_cents >= 100) ||
      args.p_list_cents !== args.p_discount_cents + args.p_final_cents
    ) {
      return raised("coupon_redemptions_amounts_check");
    }

    const row: Row = {
      coupon_id: args.p_coupon_id,
      booking_id: args.p_booking_id,
      email,
      contact_id: booking.contact_id ?? null,
      code: coupon.code,
      list_cents: args.p_list_cents,
      discount_cents: args.p_discount_cents,
      final_cents: args.p_final_cents,
    };
    const own = uses.find((use) => use.booking_id === args.p_booking_id);
    if (own) Object.assign(own, row);
    else uses.push({ id: `use-${uses.length + 1}`, ...row });
    return said("ok");
  };
}
