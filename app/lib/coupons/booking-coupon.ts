import { after } from "next/server";
import { z } from "zod";
import { getAdminClient } from "@/lib/insforge-admin";
import {
  createRateLimiter,
  type RateLimiter,
} from "@/lib/campaigns/rate-limit";
import { holdsClaim } from "@/lib/bookings/draft-claim";
import type { Visitor } from "@/lib/bookings/visitor";
import { recordBookingEvent } from "@/lib/booking-events/record";
import { holdsMoney } from "@/lib/payments/checkout-order";
import {
  decideBookingCoupon,
  type BookingCouponDeps,
  type CouponDecision,
} from "./booking-judge";
import { callerKey } from "./preview";
import type { PublicCouponReason } from "./types";

/**
 * Apply, change or remove the coupon of a booking that is waiting for its
 * payment: what the browser calls `setBookingCoupon` (the thin door is
 * `app/actions/booking-coupon.ts`). SERVER ONLY, and deliberately not a
 * `"use server"` module, for the reason `preview.ts` and
 * `save-booking-consents.ts` give: the deadline and the stand-ins below must be
 * reachable by a test and never by the browser, and every argument of an
 * action comes from the browser.
 *
 * It is where a client who came back from the bank without paying changes her
 * mind (design 2026-11-28, section 6.5): the booking keeps the coupon it had,
 * and she can drop it, swap it or apply one. It writes ONE column of
 * `bookings` (`coupon_id`) and deletes at most ONE row of `coupon_redemptions`
 * (the booking's own use). It never prices anything: the price is written by
 * the checkout when it opens the next order, and this module must NOT touch
 * `bookings.price_eur` (the Redsys notification of an order still open at the
 * bank is judged against what the last checkout wrote, so the figure has to
 * stay the one of the last order opened).
 *
 * Public on purpose, like the form: a guest has no session. What bounds it:
 *  - the input is a strict object: a key the step does not send (a price, an
 *    amount, a session type, an address, a status) refuses the whole call as
 *    `invalid_request`, and nothing about the price or the buyer can come from
 *    the body: the booking's OWN session type, service and address are read
 *    from its row and judged;
 *  - one brake per CALLER, never per address (`callerKey`): she can only
 *    reach the address of a booking she holds the claim of, so there is no
 *    list of other people's addresses to guard against;
 *  - the booking must be claimed by THIS browser (`holdsClaim`: the signed
 *    cookie the checkout asks for too, a known id proves nothing) and be
 *    open: `pending`, `payment_status` pending or failed, no money held. Any
 *    other state is `not_open` with no detail, so it tells a stranger nothing
 *    about which ids exist or whose they are;
 *  - what leaves is `ok` with `applied`, or a public reason
 *    (`PublicCouponReason`, never the team's), so the form cannot learn which
 *    personal condition she failed.
 *
 * ORDER OF THE WRITES. The booking first, as a CONDITIONAL update
 * (`status = pending`, `payment_status` pending or failed, matched rows
 * counted), and only if it matched, the redemption. The delete of a use has no
 * condition on the booking of its own, so it must never come before the
 * update that proved the booking still open at that instant: deleting first
 * would erase the use of a booking paid between the read and the write.
 * `payment_status` null is NOT open (`reserve_coupon` and the checkout's own
 * conditional write refuse it too, and PostgREST cannot say "or null" on an
 * UPDATE), so the read and the write agree.
 *
 * The delete is idempotent and keyed by the booking: on a swap it removes only
 * a row of ANOTHER coupon (`neq`), on a removal any row of the booking. It runs
 * on every removal-shaped path even when `coupon_id` was already null, so a
 * call repeated after a failed delete cleans up. Nothing here depends on
 * which coupon the booking had before. A stale row would keep a use counted
 * for a coupon she no longer holds (and, on a booking that is then paid,
 * for ever); the checkout's `reserve_coupon` replaces the row of a booking it
 * reserves again, which covers the rest.
 *
 * Time. Next runs a page's server actions one at a time, so a slow call would
 * hold up the ones queued behind it. The limit is kept HERE (`deadlineMs`, 3 s):
 * when it is up the action answers `could_not_check`. The clock is looked at
 * ONCE before the first write and never between the booking's update and the
 * redemption's delete (that is one operation: half of it would leave the
 * booking and its use disagreeing). A write already begun at the deadline is
 * finished: it is handed to `keepAlive` (`after()` of `next/server`, the
 * platform's `waitUntil`) bounded by a grace, as `saveBookingConsents` does.
 * So AFTER a `could_not_check` the coupon of the booking is UNKNOWN to the
 * browser: the step must not assume either state, and repeating the same call
 * is safe (every write is conditional and idempotent) and tells the truth.
 *
 * History. One line in the booking's history ("Cupón X aplicado" / "Cupón X
 * quitado", actor anonymous, channel system) ONLY when `coupon_id` really
 * changed, written right after the update that changed it, so a retry never
 * writes it twice.
 *
 * Everything fails closed and nothing throws.
 */

/** How long a call may occupy the page's action queue. */
export const BOOKING_COUPON_DEADLINE_MS = 3000;
/** How long a write that outlived the deadline may keep the function open. */
export const BOOKING_COUPON_GRACE_MS = 10_000;
/** 20 calls in ten minutes per caller: applying, swapping and removing a few times. */
export const BOOKING_COUPON_LIMIT = { max: 20, windowMs: 10 * 60_000 } as const;
/** As the preview's field: a pasted sentence is "not valid", not a broken request. */
export const BOOKING_COUPON_CODE_MAX = 200;

/**
 * What the step sends: the booking and the code, or `null` to remove. Strict:
 * any other key refuses the whole call.
 */
export const setBookingCouponSchema = z.strictObject({
  bookingId: z.guid(),
  code: z.string().max(BOOKING_COUPON_CODE_MAX).nullable(),
});
export type SetBookingCouponInput = z.input<typeof setBookingCouponSchema>;

/**
 * What the browser hears when it is no: the four public reasons of the judge
 * plus `not_open` (the booking cannot take a coupon change), `rate_limited`
 * (too many calls from one caller) and `invalid_request` (not what the step
 * sends).
 */
export type SetBookingCouponReason =
  PublicCouponReason | "not_open" | "rate_limited" | "invalid_request";

/**
 * `applied` is whether the booking now carries a coupon: true after an apply,
 * false after a removal, and false when the coupon is valid but the online
 * discount is the lower price (the booking then carries none).
 */
export type SetBookingCouponResult =
  | { ok: true; applied: boolean }
  | { ok: false; reason: SetBookingCouponReason };

type Db = ReturnType<typeof getAdminClient>["database"];

/**
 * What a test may stand in for. Every argument of the action itself comes from
 * the browser, so none of this is reachable from there: the door passes the
 * visitor and nothing else.
 */
export type SetBookingCouponDeps = BookingCouponDeps & {
  /** Her claims decide which booking is hers, her address the brake. */
  visitor?: Visitor;
  /** A fresh one in tests; the instance's own otherwise. */
  brake?: RateLimiter;
  deadlineMs?: number;
  graceMs?: number;
  /** The clock of the judge (a coupon's dates). */
  now?: Date;
  /** The history writer; it never throws. */
  recordEvent?: typeof recordBookingEvent;
  /** Holds the function open for a write that outlived the deadline. */
  keepAlive?: (work: Promise<unknown>) => void;
};

const sharedBrake = createRateLimiter(BOOKING_COUPON_LIMIT);

const couldNotCheck = (): SetBookingCouponResult => ({
  ok: false,
  reason: "could_not_check",
});
const notOpen = (): SetBookingCouponResult => ({
  ok: false,
  reason: "not_open",
});

/** The states that hold no money and may still be paid. */
const OPEN_PAYMENT = ["pending", "failed"];

type BookingRow = {
  id: string;
  status: string | null;
  payment_status: string | null;
  amount_paid_eur: number | string | null;
  email: string | null;
  tier_id: string | null;
  service_id: string | null;
  coupon_id: string | null;
};

type TierRow = {
  service_id: string | null;
  price_eur: number | string | null;
  price_center_eur: number | string | null;
};

/** Waiting for its payment, with nothing paid: the only state a coupon may change in. */
function isOpen(booking: BookingRow): boolean {
  return (
    booking.status === "pending" &&
    OPEN_PAYMENT.includes(booking.payment_status ?? "") &&
    !holdsMoney(booking)
  );
}

type Clock = {
  /** The deadline has passed: begin nothing new. */
  expired: () => boolean;
  /** A write has begun, so the work must be kept alive past the answer. */
  began: boolean;
};

/**
 * The booking's coupon, set or cleared, ONLY while it is still open: the
 * conditional write, and the answer says whether it matched. An empty answer
 * is "not open" (paid, cancelled or released between the read and now).
 */
async function writeCoupon(
  db: Db,
  bookingId: string,
  couponId: string | null,
): Promise<"written" | "not_open" | "failed"> {
  const { data, error } = await db
    .from("bookings")
    .update({ coupon_id: couponId })
    .eq("id", bookingId)
    .eq("status", "pending")
    .in("payment_status", OPEN_PAYMENT)
    .select("id");
  if (error) {
    console.error("[bookingCoupon] the coupon could not be written");
    return "failed";
  }
  return ((data ?? []) as unknown[]).length > 0 ? "written" : "not_open";
}

/**
 * The booking's use of a coupon, deleted: every row of the booking, or, with
 * `keepCouponId`, only a row of another coupon (the swap keeps the one that
 * is right). Idempotent; true when the database accepted it.
 */
async function dropRedemption(
  db: Db,
  bookingId: string,
  keepCouponId: string | null,
): Promise<boolean> {
  const own = db
    .from("coupon_redemptions")
    .delete()
    .eq("booking_id", bookingId);
  const { error } =
    keepCouponId === null
      ? await own
      : await own.neq("coupon_id", keepCouponId);
  if (error) {
    console.error("[bookingCoupon] the old use could not be removed");
    return false;
  }
  return true;
}

/** The code of a coupon, for the history line; null when it cannot be read. */
async function codeOf(db: Db, couponId: string | null): Promise<string | null> {
  if (!couponId) return null;
  try {
    const { data, error } = await db
      .from("coupons")
      .select("code")
      .eq("id", couponId)
      .maybeSingle();
    if (error) return null;
    const code = (data as { code?: unknown } | null)?.code;
    return typeof code === "string" && code !== "" ? code : null;
  } catch {
    return null;
  }
}

async function note(
  deps: SetBookingCouponDeps,
  bookingId: string,
  action: "applied" | "removed",
  code: string | null,
): Promise<void> {
  const label = code ? `Cupón ${code}` : "Cupón";
  await (deps.recordEvent ?? recordBookingEvent)({
    bookingId,
    channel: "system",
    event: "edited",
    // The visitor has no session: `anonymous`, as the form's own lines.
    actorRole: "anonymous",
    summary: `${label} ${action === "applied" ? "aplicado" : "quitado"}`,
    payload: { coupon: code, action },
  });
}

/**
 * The booking carries no coupon, and its use is gone: the removal, and the
 * outcome of a coupon the online discount beat. Both writes, in order; the
 * history line only when `coupon_id` held something.
 */
async function remove(
  db: Db,
  booking: BookingRow,
  deps: SetBookingCouponDeps,
  clock: Clock,
): Promise<SetBookingCouponResult> {
  if (clock.expired()) return couldNotCheck();
  clock.began = true;
  const written = await writeCoupon(db, booking.id, null);
  if (written === "not_open") return notOpen();
  if (written === "failed") return couldNotCheck();

  if (booking.coupon_id) {
    await note(
      deps,
      booking.id,
      "removed",
      await codeOf(db, booking.coupon_id),
    );
  }
  // Even with nothing on the booking: a repeated call finishes a delete that
  // failed the first time.
  if (!(await dropRedemption(db, booking.id, null))) return couldNotCheck();
  return { ok: true, applied: false };
}

async function apply(
  db: Db,
  booking: BookingRow,
  decision: Extract<CouponDecision, { kind: "attach" }>,
  deps: SetBookingCouponDeps,
  clock: Clock,
): Promise<SetBookingCouponResult> {
  if (clock.expired()) return couldNotCheck();
  clock.began = true;
  const written = await writeCoupon(db, booking.id, decision.couponId);
  if (written === "not_open") return notOpen();
  if (written === "failed") return couldNotCheck();

  if (booking.coupon_id !== decision.couponId) {
    await note(deps, booking.id, "applied", decision.code);
  }
  // A use of another coupon is stale now; the one of this coupon is kept (the
  // checkout rewrites it with the final figures).
  if (!(await dropRedemption(db, booking.id, decision.couponId))) {
    return couldNotCheck();
  }
  return { ok: true, applied: true };
}

/**
 * The work after the input, the brake and the claim: read the booking, judge
 * the coupon on ITS data, write. It never rejects (the caller races it
 * against the clock and nothing may be left unhandled).
 */
async function work(
  db: Db,
  bookingId: string,
  code: string | null,
  deps: SetBookingCouponDeps,
  clock: Clock,
): Promise<SetBookingCouponResult> {
  try {
    const { data, error } = await db
      .from("bookings")
      .select(
        "id, status, payment_status, amount_paid_eur, email, tier_id, service_id, coupon_id",
      )
      .eq("id", bookingId)
      .maybeSingle();
    if (error) {
      console.error("[bookingCoupon] the booking could not be read");
      return couldNotCheck();
    }
    const booking = data as BookingRow | null;
    // Gone, or in a state no coupon may change in.
    if (!booking || !isOpen(booking)) return notOpen();

    if (code === null) return await remove(db, booking, deps, clock);

    // The session type is the BOOKING's, read the way the checkout reads it;
    // nothing about the treatment or the price comes from the request.
    if (!booking.tier_id) return couldNotCheck();
    const { data: tierData, error: tierError } = await db
      .from("service_tiers")
      .select("service_id, price_eur, price_center_eur")
      .eq("id", booking.tier_id)
      .maybeSingle();
    const tier = tierData as TierRow | null;
    if (tierError || !tier) return couldNotCheck();
    // The checkout refuses a booking whose session type is of another service;
    // so does this.
    if (
      booking.service_id &&
      tier.service_id &&
      booking.service_id !== tier.service_id
    ) {
      return couldNotCheck();
    }
    const serviceId = tier.service_id ?? booking.service_id;
    if (!serviceId) return couldNotCheck();

    const decision = await decideBookingCoupon(
      {
        code,
        serviceId,
        tierId: booking.tier_id,
        // The web price, else the centre's: the checkout's own expression.
        priceEur: tier.price_eur ?? tier.price_center_eur,
        email: booking.email,
        // Claimed by this browser, pending, of this very address: its own use
        // is left out of the counts.
        bookingId: booking.id,
        now: deps.now ?? new Date(),
      },
      { db, judge: deps.judge, loadFacts: deps.loadFacts },
    );

    if (decision.kind === "refused") {
      // Nothing changes: she keeps whatever coupon she had.
      return { ok: false, reason: decision.reason };
    }
    if (decision.kind === "beaten") {
      // Valid, but the online discount is lower: the booking carries NO
      // coupon (a previous one is taken off too), and nothing is spent.
      return await remove(db, booking, deps, clock);
    }
    return await apply(db, booking, decision, deps, clock);
  } catch (error) {
    console.error(
      "[bookingCoupon] unexpected failure",
      error instanceof Error ? error.message : "unknown",
    );
    return couldNotCheck();
  }
}

const TIMED_OUT = Symbol("timed out");

/** The default keeper: the platform's `waitUntil`, and nothing outside a request. */
function keepFunctionAlive(work: Promise<unknown>): void {
  try {
    after(work);
  } catch {
    // Not in a request: the work goes on for as long as the process does.
  }
}

/**
 * The call, in order: the input, the brake, the claim, then the work against
 * the deadline. Never throws.
 */
export async function setBookingCouponCore(
  raw: unknown,
  deps: SetBookingCouponDeps = {},
): Promise<SetBookingCouponResult> {
  try {
    const parsed = setBookingCouponSchema.safeParse(raw);
    if (!parsed.success) return { ok: false, reason: "invalid_request" };

    // The brake is per caller. Without an address there is nobody to count.
    const caller = callerKey(deps.visitor?.ip);
    if (caller && !(deps.brake ?? sharedBrake).take(caller)) {
      return { ok: false, reason: "rate_limited" };
    }

    // A known id proves nothing: this browser must hold the claim. Checked
    // before any read, so an id that is not hers costs the database nothing.
    const bookingId = parsed.data.bookingId.toLowerCase();
    if (!holdsClaim(deps.visitor?.claims, bookingId)) return notOpen();

    const db = deps.db ?? getAdminClient().database;
    let expired = false;
    const clock: Clock = { expired: () => expired, began: false };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const over = new Promise<typeof TIMED_OUT>((resolve) => {
      timer = setTimeout(() => {
        expired = true;
        resolve(TIMED_OUT);
      }, deps.deadlineMs ?? BOOKING_COUPON_DEADLINE_MS);
    });
    const running = work(db, bookingId, parsed.data.code, deps, clock);
    try {
      const answer = await Promise.race([running, over]);
      if (answer !== TIMED_OUT) return answer;
    } finally {
      clearTimeout(timer);
    }

    // Answered at the deadline so the page's queue moves. A write that was
    // begun is not abandoned to a promise the platform may kill with the
    // response: it is held open, for a bounded time.
    console.error("[bookingCoupon] ran out of time; answered without it");
    if (clock.began) {
      let release = () => {};
      const grace = new Promise<void>((resolve) => {
        const handle = setTimeout(
          resolve,
          deps.graceMs ?? BOOKING_COUPON_GRACE_MS,
        );
        release = () => clearTimeout(handle);
      });
      const kept = Promise.race([running.then(() => undefined), grace]).finally(
        release,
      );
      try {
        (deps.keepAlive ?? keepFunctionAlive)(kept);
      } catch {
        release();
      }
    }
    return couldNotCheck();
  } catch {
    return couldNotCheck();
  }
}
