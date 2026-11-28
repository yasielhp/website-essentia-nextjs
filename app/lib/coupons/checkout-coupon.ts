import { getAdminClient } from "@/lib/insforge-admin";
import { ALREADY_PAID, holdsMoney } from "@/lib/payments/checkout-order";
import {
  createRateLimiter,
  type RateLimiter,
} from "@/lib/campaigns/rate-limit";
import { normalizeEmail } from "@/utils/contact";
import { formatPrice } from "@/utils/format";
import { decideBookingCoupon, type BookingCouponDeps } from "./booking-judge";
import { callerKey } from "./preview";
import { MIN_CHARGE_CENTS, publicReasonOf } from "./rules";
import type { CouponRejection, PublicCouponReason } from "./types";

/**
 * The coupon side of the checkout (`/api/checkout/booking-session`): what the
 * route asks before it opens a Redsys order for a booking, and what it does
 * with the answer. The route stays thin and money-shaped; every decision about
 * the coupon is here, in one place, and every database call is told apart so a
 * test (and `coupons-writes.test.ts` / `bookings-writes.test.ts`) can pin it.
 * SERVER ONLY.
 *
 * WHAT THE CHECKOUT OWNS. Three things about a booking's coupon, and nobody
 * else touches them (`setBookingCoupon` writes `bookings.coupon_id` and
 * nothing else; see its header):
 *  - the USE: a row of `coupon_redemptions`, written only by the database
 *    function `reserve_coupon` (idempotent per booking, it replaces the
 *    booking's own row) and freed only by `release_coupon_use`; this module is
 *    the only caller of both, and it never queries the table;
 *  - the PRICE: `bookings.price_eur`, the figure the Redsys notification
 *    judges a payment against, written by the route's one conditional update;
 *  - the DETACH: a coupon that stopped working is taken off the booking
 *    (`coupon_id` back to null), as a compare-and-set.
 *
 * THE INVARIANT. A discounted payment must never land with no use counted. An
 * order opened at the bank earlier was priced with the coupon, and the
 * notification judges it only against `price_eur`, so while `price_eur` still
 * holds the discounted figure the use must keep counting. Therefore a row is
 * freed ONLY after the route's conditional write has rewritten the price to
 * one WITHOUT the discount (`releaseStaleUse`, the booking carries no coupon);
 * a checkout that refuses (a coupon that no longer works) detaches the coupon
 * and frees nothing, because it opens no order and `price_eur` is untouched.
 * The row keeps counting until the booking is cancelled (the 30 minutes of an
 * unpaid one) or the next order replaces or frees it: it can only make a
 * coupon look used for a moment, never give one away.
 *
 * The release is ATOMIC in the database, never a delete sent by this code:
 * `release_coupon_use` locks the booking only while it carries no coupon and
 * deletes the row only if it got the lock. A plain delete here would race
 * another tab of the same client that applies a coupon, presses Pay and
 * reserves between the route's write and the delete (the SDK retries a
 * request that met a 5xx, so the gap is not a round trip): the late delete
 * would remove a LIVE use with the discount about to be charged. Held to
 * `reserve_coupon`'s own lock, the two are serialised and the booking's coupon
 * is read again once the lock is got.
 *
 * WHAT STAYS COUNTED, ON PURPOSE. A use is live while its booking is not
 * cancelled, and what cancels an unpaid web booking is the 30 minute cron
 * (`expireUnpaidBookings`), which only releases bookings made by a client or an
 * anonymous visitor (`created_by_role`). A booking that cron never releases (a
 * pending one made by staff) therefore keeps its use counting until somebody
 * cancels it, and a use reserved by a call that then lost the race above
 * lives until its booking is cancelled or expires. Both only ever make a
 * coupon look used up for longer, never give a discount away.
 *
 * THE STEPS, in the order the route runs them (after the claim, the booking,
 * the cancelled / already-paid / not-pending checks, the session type and its
 * price):
 *  1. Read the booking's coupon in a read of its own (`coupon_id`, `email`).
 *     The route's existing `select` of `bookings` never names the column, so
 *     the code works unchanged when it is deployed before the migration is
 *     applied: a database that answers "no such column" is `none` (no coupon
 *     feature, no `coupon_id` in any query), any other failure of the read is
 *     `try_again` and no payment (never charge a price she was not shown).
 *  2. No coupon: the ordinary price (`guard: no_coupon`). The route conditions
 *     its write on the booking still carrying none and, after it matched,
 *     frees a stale use (`releaseStaleUse`, one atomic call to the database).
 *  3. A coupon: the shared judge (`decideBookingCoupon`, read only) on the
 *     booking's OWN session type, service, list price and address. The CLAIM
 *     was verified at the top of the route (`holdsClaim`), so the booking id is
 *     the browser's own and the judge may leave its use out of the counts.
 *      - refused (a coupon that no longer works): detach, `coupon_unavailable`
 *        with the public reason, NO payment. That includes a refusal of
 *        `could_not_check`, which a failed read can cause too: the coupon
 *        comes off anyway, on purpose. She loses nothing she cannot get back
 *        (she applies it again) and is told so; the alternative, `try_again`
 *        with the coupon still on, would loop her on a coupon the judge cannot
 *        read, with no way forward but to find the remove button;
 *      - beaten (the online discount is lower): detach and go on at the
 *        ordinary price, which is what the payment step showed;
 *      - attached: `reserve_coupon` (the lock that serialises the last use),
 *        then the judge's own charge.
 *  4. The route's conditional write also names the coupon it priced with, so
 *     a change from another tab between the reserve and the write matches no
 *     row (`changed`), never a price for a coupon the booking no longer holds.
 *     A use reserved by a call that then loses that race is left: the next
 *     opening replaces or deletes it, and cancelling the booking frees it.
 *
 * THE BRAKE. Taking a use is the one expensive, locking thing a visitor can
 * make this route do over and over (the route is public, the booking only has
 * to be hers). It is held to `CHECKOUT_COUPON_LIMIT` attempts per CALLER (the
 * address of the request, an IPv6 one as its /64: `callerKey`), counted only
 * when an order with a coupon is about to take its use, so an ordinary checkout
 * is never counted, and never per address of a booking (that would let a
 * stranger spend a client's turns). Over it, the answer is `try_again` and
 * nothing is reserved. It lives in the memory of the instance, a brake and not
 * a guarantee, like every other one here. No address (local development, an
 * unreadable header) means no limit, as everywhere else.
 *
 * THE PRICE SHE WAS SHOWN. A form that has a coupon in play (applied, or
 * beaten by the online discount) tells the route the total it shows
 * (`expectedChargeCents`, whole cents). The route compares it with the charge it
 * is about to open an order for, and when they differ answers `changed` BEFORE
 * anything else happens: no use is reserved, nothing is written (not even the
 * coupon taken off), no order is opened. It is the structural guard of "never
 * charge an amount she did not see": whatever made the screen and the booking
 * drift apart (the judge failing for a moment, a coupon changed in another tab,
 * the online discount edited) ends in a screen that asks again, not in a
 * payment. Absent means no check, which is what every request without a coupon
 * has always been; a value that is not a positive whole number is refused
 * (`parseExpectedCharge`, 400), because a malformed expectation must not
 * silently turn the guard off.
 *
 * Everything fails closed and nothing throws: whatever cannot be read or does
 * not add up is "no payment opened", which costs the client a retry, never the
 * centre a wrong price.
 *
 * ANSWERS THE PAYMENT STEP READS (the route's `code`):
 *  - 409 `coupon_unavailable` + `reason` (`PublicCouponReason`): the coupon no
 *    longer works, it has been taken off, nothing is charged; she sees the
 *    normal price and presses Pay again if she wants to;
 *  - 409 `changed`: the booking moved while the order was being opened (an
 *    apply, a swap or a removal in another tab), or the price the order would
 *    be opened for is not the one the form says it showed (`expectedChargeCents`,
 *    below): reload the step;
 *  - 409 `not_open`: the booking is not waiting for a payment (the database
 *    refused to reserve);
 *  - 409 `already_paid`: money is held; the form shows the booking as paid;
 *  - 503 `try_again`: something could not be read or written; nothing was
 *    charged and nothing else changed.
 */

type Db = ReturnType<typeof getAdminClient>["database"];

/** The answer's code for a coupon that no longer works. */
export const COUPON_UNAVAILABLE = "coupon_unavailable";
/** The booking moved while its order was being opened: reload. */
export const CHANGED = "changed";
/** Something could not be read or written: nothing was charged. */
export const TRY_AGAIN = "try_again";
/** The route's own code for a booking that is not waiting for its payment. */
const NOT_OPEN = "not_open";

/** The states that hold no money and may still be paid (as the route's write). */
const OPEN_PAYMENT = ["pending", "failed"];

/** An answer the route sends as it is, and no payment is opened. */
export type CheckoutStop = {
  kind: "stop";
  status: number;
  body: Record<string, unknown>;
};

/**
 * What the route's conditional write must also say about `coupon_id`:
 *  - `none`: the database has no such column (the migration is not applied),
 *    so NO query names it and the write is exactly what it always was;
 *  - `no_coupon`: the booking carries none, and must still carry none;
 *  - `coupon`: the booking carries this coupon, and must still carry it.
 */
export type CouponGuard =
  | { kind: "none" }
  | { kind: "no_coupon" }
  | { kind: "coupon"; couponId: string };

/** The coupon an order is priced with: the judge's numbers, in cents. */
export type CheckoutCoupon = {
  couponId: string;
  code: string;
  listCents: number;
  discountCents: number;
  chargeCents: number;
};

export type CheckoutCouponPlan =
  | { kind: "go"; guard: CouponGuard; coupon: CheckoutCoupon | null }
  | CheckoutStop;

export type CheckoutCouponInput = {
  db: Db;
  bookingId: string;
  /** The booking's own session type (`bookings.tier_id`). */
  tierId: string;
  /** The session type's service, else the booking's. */
  serviceId: string | null;
  /** The caller's address (`forwardedIp`), for the brake; null counts nobody. */
  ip?: string | null;
  /** The web price, else the centre's, as the table holds it: the route's own expression. */
  priceEur: unknown;
  /**
   * What the form says it showed, to compare with the charge the order would
   * open for (see "THE PRICE SHE WAS SHOWN"). Absent: no check. The ordinary
   * charge is a function because it is a read of the settings, asked only when
   * a comparison needs it (a request with no expectation, or one whose coupon
   * is taken, never reads it here), and it is the SAME figure the route then
   * charges: the route hands over one memoized read.
   */
  expect?: {
    chargeCents: number;
    ordinaryChargeCents: () => Promise<number>;
  };
};

/**
 * How many times one caller may have a coupon's use taken in ten minutes. A
 * real client takes it once, or a few times when she changes her mind and comes
 * back from the bank; a script trying codes or hammering the lock takes it
 * thirty-one times.
 */
export const CHECKOUT_COUPON_LIMIT = {
  max: 30,
  windowMs: 10 * 60_000,
} as const;

const sharedBrake = createRateLimiter(CHECKOUT_COUPON_LIMIT);

/**
 * The address of the request, as the public actions read it (`clientIp` of
 * `auth-security.ts`, which reads it from `next/headers` and so cannot be used
 * where a test hands in a plain request): the head of `x-forwarded-for`, which
 * the host rewrites rather than extends, and only if it is plainly an address.
 * Null means "nobody to count".
 */
export function forwardedIp(header: string | null | undefined): string | null {
  const first = header?.split(",")[0]?.trim();
  if (!first) return null;
  return /^[0-9a-fA-F:.]+$/.test(first) && first.length <= 45 ? first : null;
}

/** What a test may stand in for. The route passes nothing. */
export type CheckoutCouponDeps = {
  decide?: typeof decideBookingCoupon;
  /** A fresh brake in a test; the instance's own otherwise. */
  brake?: RateLimiter;
  /** Handed to the judge: the database for its reads, its own stand-ins. */
  judge?: BookingCouponDeps;
  now?: Date;
};

const stop = (status: number, body: Record<string, unknown>): CheckoutStop => ({
  kind: "stop",
  status,
  body,
});

const tryAgain = (): CheckoutStop =>
  stop(503, { error: TRY_AGAIN, code: TRY_AGAIN });

const notOpen = (): CheckoutStop =>
  stop(409, {
    error: "Booking is not waiting for a payment",
    code: NOT_OPEN,
  });

const unavailable = (reason: PublicCouponReason): CheckoutStop =>
  stop(409, {
    error: "Coupon is no longer available",
    code: COUPON_UNAVAILABLE,
    reason,
  });

const alreadyPaid = (): CheckoutStop =>
  stop(409, { error: "Booking is already paid", code: ALREADY_PAID });

const changed = (): CheckoutStop =>
  stop(409, { error: "Booking changed", code: CHANGED });

/** The price the order would open for is not the one the form showed. */
const priceChanged = (): CheckoutStop =>
  stop(409, { error: "Price changed", code: CHANGED });

/** The answer's code for a request the route cannot read. */
export const INVALID_REQUEST = "invalid_request";

/**
 * What the request says it was shown. Three answers, never a guess:
 *  - absent (the key is not there): no check, as every request without a
 *    coupon has always been;
 *  - a positive whole number of cents: the check;
 *  - anything else (a string, a fraction, zero, negative, `null`, a number
 *    too big to be exact): invalid. The route refuses it (400) rather than
 *    reading it as absent, so a broken form cannot lose the guard in silence.
 */
export type ExpectedCharge =
  { kind: "absent" } | { kind: "cents"; cents: number } | { kind: "invalid" };

export function parseExpectedCharge(value: unknown): ExpectedCharge {
  if (value === undefined) return { kind: "absent" };
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) {
    return { kind: "cents", cents: value };
  }
  return { kind: "invalid" };
}

/** The 400 of a malformed expectation. */
export const invalidExpectation = (): CheckoutStop =>
  stop(400, {
    error: "expectedChargeCents must be a positive whole number of cents",
    code: INVALID_REQUEST,
  });

/**
 * Whether a database error says `bookings.coupon_id` is not there (the
 * migration has not been applied). Postgres answers a select of a column that
 * does not exist with SQLSTATE `42703`, and PostgREST passes it through as a
 * plain object `{ code: "42703", message: "column bookings.coupon_id does not
 * exist", details, hint }` (read from the live database on 2026-11-28 with a
 * select of exactly that column; also `relation "public.coupon_redemptions"
 * does not exist`, `42P01`, for the table). The cost of missing it is that
 * EVERY payment answers `try_again` until the migration is applied, so the
 * test is wide, and the code is not trusted to be the only way it shows:
 *  - `42703` (and the schema cache's own `PGRST204`), whatever the text: the
 *    read this is asked about selects `coupon_id` and `email`, and `email` has
 *    always been there, so it can only be the new column;
 *  - or the MESSAGE, whatever the code: it names `coupon_id` and says it does
 *    not exist or could not be found. A layer between the database and the
 *    SDK may wrap the error and give it a code of its own (`DATABASE_ERROR`),
 *    keeping the text.
 * Any OTHER database error (a timeout, a permission, a dead connection) names
 * neither, so it is not "absent": it is a failure, and the route does not
 * charge on a guess. The table's own missing relation says `coupon_redemptions`,
 * not `coupon_id`, so it is not taken for the column either.
 */
export function isMissingCouponColumn(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  if (code === "42703" || code === "PGRST204") return true;
  return (
    typeof message === "string" &&
    /\bcoupon_id\b/.test(message) &&
    /does not exist|could not find/i.test(message)
  );
}

type CouponRead =
  | { kind: "absent" }
  | { kind: "failed" }
  | { kind: "gone" }
  | { kind: "row"; couponId: string | null; email: string | null };

/** The booking's coupon and address, in a read of their own. */
async function readBookingCoupon(
  db: Db,
  bookingId: string,
): Promise<CouponRead> {
  const { data, error } = await db
    .from("bookings")
    .select("coupon_id, email")
    .eq("id", bookingId)
    .maybeSingle();
  if (error) {
    if (isMissingCouponColumn(error)) return { kind: "absent" };
    console.error("[checkoutCoupon] the booking's coupon could not be read");
    return { kind: "failed" };
  }
  if (!data) return { kind: "gone" };
  const row = data as { coupon_id?: unknown; email?: unknown };
  // The column is there (the read succeeded), so a missing key is only a
  // stand-in's shortcut and means "no coupon". A value that is neither
  // nothing nor an id is not read as "no coupon": nothing is charged on it.
  const raw = row.coupon_id ?? null;
  if (raw !== null && (typeof raw !== "string" || raw === "")) {
    return { kind: "failed" };
  }
  return {
    kind: "row",
    couponId: raw,
    email: typeof row.email === "string" ? row.email : null,
  };
}

/** The code of the coupon the booking carries; "gone" when no such coupon. */
async function readCode(
  db: Db,
  couponId: string,
): Promise<string | "gone" | "failed"> {
  const { data, error } = await db
    .from("coupons")
    .select("code")
    .eq("id", couponId)
    .maybeSingle();
  if (error) {
    console.error("[checkoutCoupon] the coupon could not be read");
    return "failed";
  }
  const code = (data as { code?: unknown } | null)?.code;
  return typeof code === "string" && code !== "" ? code : "gone";
}

/**
 * Takes the coupon off the booking: `coupon_id` back to null, and nothing
 * else. A compare-and-set on the coupon it read (`setBookingCoupon`'s own
 * shape): the booking must still be open and still carry THAT coupon, so a
 * swap made in another tab between the read and this write is not undone.
 * Writes no price and no use: see the invariant in the header.
 */
async function detach(
  db: Db,
  bookingId: string,
  couponId: string,
): Promise<"detached" | "moved" | "failed"> {
  const { data, error } = await db
    .from("bookings")
    .update({ coupon_id: null })
    .eq("id", bookingId)
    .eq("coupon_id", couponId)
    .eq("status", "pending")
    .in("payment_status", OPEN_PAYMENT)
    .select("id");
  if (error) {
    console.error("[checkoutCoupon] the coupon could not be taken off");
    return "failed";
  }
  return ((data ?? []) as unknown[]).length > 0 ? "detached" : "moved";
}

/**
 * The write found no open booking to change. Money held is `already_paid`
 * (what a payment notified between the read and the write always was);
 * anything else (a coupon changed in another tab, a booking released, a read
 * that fails) is `changed`: the step reloads and shows the truth.
 */
export async function lostWrite(
  db: Db,
  bookingId: string,
): Promise<CheckoutStop> {
  try {
    const { data } = await db
      .from("bookings")
      .select("id, payment_status, amount_paid_eur")
      .eq("id", bookingId)
      .maybeSingle();
    const row = data as {
      payment_status: string | null;
      amount_paid_eur: number | string | null;
    } | null;
    if (row && holdsMoney(row)) return alreadyPaid();
  } catch {
    // The read could not say: the step reloads and finds out.
  }
  return changed();
}

/** Refuses the coupon: taken off the booking, never charged, never spent. */
async function dead(
  db: Db,
  bookingId: string,
  couponId: string,
  reason: PublicCouponReason,
): Promise<CheckoutStop> {
  const detached = await detach(db, bookingId, couponId);
  if (detached === "failed") return tryAgain();
  if (detached === "moved") return lostWrite(db, bookingId);
  return unavailable(reason);
}

/** What `reserve_coupon` says when it will not give the use, in public words. */
function reasonOfReserve(answer: string): PublicCouponReason {
  switch (answer) {
    case "not_found":
    case "inactive":
    case "not_started":
    case "expired":
    case "exhausted":
    case "client_limit":
      return publicReasonOf(answer satisfies CouponRejection);
    default:
      // A word this code does not know: the least it can say.
      return "could_not_check";
  }
}

/** Whole cents that add up as the table's CHECK demands (and the bank accepts). */
function amountsAddUp(coupon: CheckoutCoupon): boolean {
  const { listCents, discountCents, chargeCents } = coupon;
  return (
    [listCents, discountCents, chargeCents].every(Number.isSafeInteger) &&
    discountCents > 0 &&
    // The least the bank charges and the table accepts; never a zero payment.
    chargeCents >= MIN_CHARGE_CENTS &&
    listCents === discountCents + chargeCents
  );
}

/**
 * Takes the use for this booking (`reserve_coupon`: the coupon's row is
 * locked, the live uses counted, the booking's own row replaced). The three
 * amounts are checked BEFORE the call, because the function's own CHECK on
 * them raises the same SQLSTATE (`23514`) as "the booking is not open", and a
 * bug in the amounts must not reach the client as "not open".
 */
async function reserve(
  db: Db,
  bookingId: string,
  email: string,
  coupon: CheckoutCoupon,
): Promise<"ok" | CheckoutStop> {
  let answer;
  try {
    answer = await db.rpc("reserve_coupon", {
      p_coupon_id: coupon.couponId,
      p_booking_id: bookingId,
      p_email: email,
      p_list_cents: coupon.listCents,
      p_discount_cents: coupon.discountCents,
      p_final_cents: coupon.chargeCents,
    });
  } catch {
    console.error("[checkoutCoupon] the use could not be reserved");
    return tryAgain();
  }
  const { data, error } = answer;
  if (error) {
    console.error("[checkoutCoupon] the use could not be reserved");
    // The function raises `check_violation` for a booking that is not open
    // (or whose address is not the one given): there is no payment to open.
    return (error as { code?: unknown }).code === "23514"
      ? notOpen()
      : tryAgain();
  }
  // A text-returning function comes back as a bare string, as
  // `check_email_role` does for `isMemberAddress`. Anything else is not an
  // answer this code knows: nothing is charged on it.
  if (typeof data !== "string") {
    console.error("[checkoutCoupon] the use came back in a shape unknown");
    return tryAgain();
  }
  if (data === "ok") return "ok";
  return dead(db, bookingId, coupon.couponId, reasonOfReserve(data));
}

/**
 * Whether the ORDINARY charge (the online price, no coupon) is what the form
 * says it showed. True with no expectation. Asked before anything is written.
 */
async function ordinaryAsShown(input: CheckoutCouponInput): Promise<boolean> {
  if (!input.expect) return true;
  return (
    (await input.expect.ordinaryChargeCents()) === input.expect.chargeCents
  );
}

async function resolve(
  input: CheckoutCouponInput,
  deps: CheckoutCouponDeps,
): Promise<CheckoutCouponPlan> {
  const { db, bookingId } = input;

  const read = await readBookingCoupon(db, bookingId);
  // The migration is not applied: nothing about coupons exists, and the
  // checkout is exactly what it was before them.
  if (read.kind === "absent") {
    if (!(await ordinaryAsShown(input))) return priceChanged();
    return { kind: "go", guard: { kind: "none" }, coupon: null };
  }
  if (read.kind === "failed") return tryAgain();
  if (read.kind === "gone") return changed();
  if (read.couponId === null) {
    // No coupon on the booking. If the form showed a coupon's price, the
    // booking lost it (the judge failing for a moment took it off, another
    // tab): the ordinary price is not what she saw.
    if (!(await ordinaryAsShown(input))) return priceChanged();
    return { kind: "go", guard: { kind: "no_coupon" }, coupon: null };
  }

  const couponId = read.couponId;
  const code = await readCode(db, couponId);
  if (code === "failed") return tryAgain();
  const email = normalizeEmail(read.email);
  // Without a service, a code or an address the coupon cannot be judged or
  // reserved (the function insists on the booking's address): it comes off.
  if (code === "gone") return dead(db, bookingId, couponId, "invalid");
  if (!input.serviceId || !email) {
    return dead(db, bookingId, couponId, "could_not_check");
  }

  const decision = await (deps.decide ?? decideBookingCoupon)(
    {
      code,
      serviceId: input.serviceId,
      tierId: input.tierId,
      priceEur: input.priceEur,
      email: read.email,
      // The browser's own booking: the claim was verified at the top of the
      // route (`holdsClaim`), it is `pending` and this address's. The judge
      // uses it only to leave the booking's own use out of its counts.
      bookingId,
      now: deps.now ?? new Date(),
    },
    { db, ...deps.judge },
  );

  if (decision.kind === "refused") {
    return dead(db, bookingId, couponId, decision.reason);
  }
  if (decision.kind === "beaten") {
    // Valid, but the online discount is the lower price, which is what the
    // payment step showed. The booking carries no coupon from here on: the
    // ordinary price, and the route frees the use once it has rewritten it.
    // If the form showed something else, nothing is touched: the coupon stays
    // on the booking and she is shown the price again.
    if (!(await ordinaryAsShown(input))) return priceChanged();
    const detached = await detach(db, bookingId, couponId);
    if (detached === "failed") return tryAgain();
    if (detached === "moved") return lostWrite(db, bookingId);
    return { kind: "go", guard: { kind: "no_coupon" }, coupon: null };
  }

  const coupon: CheckoutCoupon = {
    couponId: decision.couponId,
    code: decision.code,
    listCents: decision.listCents,
    discountCents: decision.discountCents,
    chargeCents: decision.chargeCents,
  };
  // The judge priced the coupon the booking carries, or nothing is charged.
  if (coupon.couponId !== couponId || !amountsAddUp(coupon)) {
    console.error("[checkoutCoupon] the coupon's amounts do not add up");
    return tryAgain();
  }

  // The charge the judge made is what she was shown, or nothing is reserved:
  // not the use, not the price, not an order. Before the brake too, so a
  // screen that asks again spends none of her attempts.
  if (input.expect && coupon.chargeCents !== input.expect.chargeCents) {
    return priceChanged();
  }

  // The brake of the one thing that takes a lock: per caller, only here (an
  // order with a coupon about to take its use), and before anything is
  // reserved. Over the limit nothing changes and she may try again later.
  const caller = callerKey(input.ip);
  if (caller && !(deps.brake ?? sharedBrake).take(caller)) {
    console.error("[checkoutCoupon] too many uses taken from one caller");
    return tryAgain();
  }

  const reserved = await reserve(db, bookingId, email, coupon);
  if (reserved !== "ok") return reserved;
  return {
    kind: "go",
    guard: { kind: "coupon", couponId: coupon.couponId },
    coupon,
  };
}

/**
 * What to do about the booking's coupon before an order is opened. Never
 * throws: an unforeseen failure is `try_again`.
 */
export async function resolveCheckoutCoupon(
  input: CheckoutCouponInput,
  deps: CheckoutCouponDeps = {},
): Promise<CheckoutCouponPlan> {
  try {
    return await resolve(input, deps);
  } catch (error) {
    // Never the exception itself: it may name a table or a column.
    console.error(
      "[checkoutCoupon] unexpected failure",
      error instanceof Error ? error.message : "unknown",
    );
    return tryAgain();
  }
}

/** The two conditions the route's write may add: `is` and `eq`, whatever the builder. */
type Conditionable<Q> = {
  is: (column: string, value: null) => Q;
  eq: (column: string, value: string) => Q;
};

/**
 * The route's conditional write, with the coupon it priced with added to its
 * conditions, so the price it writes is only ever for the coupon the booking
 * still carries. `none` adds nothing: the column may not exist.
 */
export function guardCoupon<Q extends Conditionable<Q>>(
  query: Q,
  guard: CouponGuard,
): Q {
  if (guard.kind === "none") return query;
  if (guard.kind === "no_coupon") return query.is("coupon_id", null);
  return query.eq("coupon_id", guard.couponId);
}

/**
 * Frees the booking's use of a coupon it no longer carries, AFTER the route's
 * conditional write has put a price without the discount on the booking (see
 * the invariant in the header): a stale row (an earlier order's coupon that
 * she removed, or that the online discount beat) must not keep counting once
 * the booking is priced without it. Only for `no_coupon`.
 *
 * One call to the database function `release_coupon_use`, which decides and
 * deletes in one transaction: it deletes the row only if the booking STILL
 * carries no coupon at the moment it gets its lock, so a coupon another tab
 * applied and reserved since the route's write keeps its LIVE use (a delete
 * sent from here could not know). A failure is logged and changes nothing: the
 * payment is open and the price written is the ordinary one, so a leftover row
 * can only make a coupon look used for as long as the booking lives, never
 * give a discount.
 */
export async function releaseStaleUse(
  db: Db,
  bookingId: string,
  guard: CouponGuard,
): Promise<void> {
  if (guard.kind !== "no_coupon") return;
  try {
    const { error } = await db.rpc("release_coupon_use", {
      p_booking_id: bookingId,
    });
    if (error) {
      console.error("[checkoutCoupon] a stale use could not be released");
    }
  } catch {
    console.error("[checkoutCoupon] a stale use could not be released");
  }
}

/**
 * What the `payment/checkout` entry of the history adds when a coupon is in
 * play: a Spanish line like the rest of the entry and the numbers the use was
 * reserved with. Never the coupon's name, its eligibility or its limits: the
 * history is read by more people than may know them.
 */
export function couponHistory(coupon: CheckoutCoupon | null): {
  summary: string;
  payload: Record<string, unknown>;
} {
  if (!coupon) return { summary: "", payload: {} };
  return {
    summary: ` · cupón ${coupon.code} −${formatPrice(coupon.discountCents / 100, "es")}`,
    payload: {
      couponId: coupon.couponId,
      couponCode: coupon.code,
      listCents: coupon.listCents,
      discountCents: coupon.discountCents,
    },
  };
}
