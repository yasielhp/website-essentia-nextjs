import { after } from "next/server";
import { z } from "zod";
import { getAdminClient } from "@/lib/insforge-admin";
import { removeBookingFromCalendars } from "@/lib/calendar-propagate";
import {
  createRateLimiter,
  type RateLimiter,
} from "@/lib/campaigns/rate-limit";
import { recordBookingEvent } from "@/lib/booking-events/record";
import { callerKey } from "@/lib/coupons/preview";
import { holdsMoney } from "@/lib/payments/checkout-order";
import { holdsClaim } from "./draft-claim";
import type { Visitor } from "./visitor";

/**
 * A client who left the bank without paying gets her booking released, so she
 * can start again: what the browser calls `releaseAbandonedBooking` (the thin
 * door is `app/actions/booking-release.ts`). SERVER ONLY, and deliberately not
 * a `"use server"` module, for the reason `setBookingCouponCore` gives: the
 * deadline and the stand-ins below must be reachable by a test and never by the
 * browser, and every argument of an action comes from the browser.
 *
 * WHY. The checkout's cancel address is `/booking?payment=cancel&bookingId=…`.
 * A card declined, or "cancel" at the bank, lands there, and until now nothing
 * read it: the visitor started a NEW booking while the old one, still
 * `pending`, held its hour AND its coupon's use for the rest of its thirty
 * minutes (the cron releases it only then). So a coupon limited to one use per
 * client answered "not available for this booking" to the very person who had
 * not used it, and the hour she had just chosen was taken by herself.
 *
 * WHAT IT DOES. Cancels that one booking, with ONE conditional update, and
 * writes ONE line of its history. Nothing else: no price, no coupon column, no
 * use of a coupon (a use counts only while its booking is not cancelled, so
 * cancelling is what frees it), no refund (it holds no money). The hour is
 * freed the same way, because a cancelled booking holds none. It also takes the
 * booking off the calendars, as the thirty-minute cron does for the ones it
 * cancels (a booking is not meant to have reached one; if the hourly sync
 * copied it first, this is what removes it).
 *
 * WHY IT IS SAFE TO DO.
 *  - Redsys does not let an order that was refused or cancelled be paid again,
 *    so there is nothing to wait for at the bank.
 *  - If money nevertheless arrives later (a second tab that was still on the
 *    card page, a notification that was slow), the Redsys webhook's own
 *    "the money wins" revival handles a payment for a cancelled booking,
 *    exactly as it does for one the thirty-minute cron cancelled.
 *  - It only ever acts on a booking THIS browser holds the claim of
 *    (`holdsClaim`: the signed cookie the checkout asks for too, a known id
 *    proves nothing), that is `pending`, whose payment is `pending` or `failed`
 *    and that holds no money (`holdsMoney`). A booking in any other state
 *    (confirmed, paid, deposit paid, refunded, a draft, already cancelled, one
 *    that is not there, one that is not hers) is a NO-OP, and the answer is
 *    the same for all of them, so it tells a stranger nothing about which ids
 *    exist or whose they are.
 *  - The update repeats the state it was decided on (`status = pending`,
 *    `payment_status` in pending/failed), so a payment that lands between the
 *    read and the write matches nothing and is not cancelled underneath her.
 *
 * Public on purpose, like the form: a guest has no session. Its input is a
 * strict object (one key), it keeps one brake per CALLER (never per booking
 * or address), and it answers within a deadline of its own: Next runs a page's
 * server actions one at a time, so a slow call would hold up the calendar's
 * availability behind it. A write that was begun at the deadline is finished
 * (handed to `keepAlive`, bounded by a grace). It never throws, and it always
 * answers ONE shape, `{ released }`.
 */

/** How long a call may occupy the page's action queue. */
export const RELEASE_DEADLINE_MS = 3000;
/** How long a write that outlived the deadline may keep the function open. */
export const RELEASE_GRACE_MS = 10_000;
/** 10 calls in ten minutes per caller: one per return from the bank. */
export const RELEASE_LIMIT = { max: 10, windowMs: 10 * 60_000 } as const;

/** The history line, in the language of the rest of the history. */
export const RELEASE_SUMMARY =
  "Pago no completado: la reserva se libera para empezar de nuevo";

/** What the step sends: the booking, and nothing else. */
export const releaseSchema = z.strictObject({ bookingId: z.guid() });

/** One shape, whatever happened: `released` is whether THIS call cancelled it. */
export type ReleaseResult = { released: boolean };

type Db = ReturnType<typeof getAdminClient>["database"];

export type ReleaseDeps = {
  /** Her claims decide which booking is hers, her address the brake. */
  visitor?: Visitor;
  db?: Db;
  /** A fresh one in tests; the instance's own otherwise. */
  brake?: RateLimiter;
  deadlineMs?: number;
  graceMs?: number;
  /** The history writer; it never throws. */
  recordEvent?: typeof recordBookingEvent;
  /** Takes the booking off the calendars; failures are swallowed. */
  removeFromCalendars?: (bookingId: string) => Promise<unknown>;
  /** Holds the function open for a write that outlived the deadline. */
  keepAlive?: (work: Promise<unknown>) => void;
};

const sharedBrake = createRateLimiter(RELEASE_LIMIT);

const NO: ReleaseResult = { released: false };

/** The states that hold no money and may still be paid. */
const OPEN_PAYMENT = ["pending", "failed"];

type Row = {
  status: string | null;
  payment_status: string | null;
  amount_paid_eur: number | string | null;
};

/** Waiting for its payment with nothing paid: the only state this acts on. */
function isOpen(row: Row): boolean {
  return (
    row.status === "pending" &&
    OPEN_PAYMENT.includes(row.payment_status ?? "") &&
    !holdsMoney(row)
  );
}

type Clock = { expired: () => boolean; began: boolean };

async function work(
  db: Db,
  bookingId: string,
  deps: ReleaseDeps,
  clock: Clock,
): Promise<ReleaseResult> {
  try {
    const { data, error } = await db
      .from("bookings")
      .select("status, payment_status, amount_paid_eur")
      .eq("id", bookingId)
      .maybeSingle();
    if (error) {
      console.error("[releaseAbandoned] the booking could not be read");
      return NO;
    }
    const row = data as Row | null;
    if (!row || !isOpen(row)) return NO;

    // The clock is looked at ONCE, before the write: after the deadline
    // nothing new is begun, and a write already begun is finished.
    if (clock.expired()) return NO;
    clock.began = true;
    const { data: updated, error: writeError } = await db
      .from("bookings")
      .update({ status: "cancelled" })
      .eq("id", bookingId)
      .eq("status", "pending")
      .in("payment_status", OPEN_PAYMENT)
      .select("id");
    if (writeError) {
      console.error("[releaseAbandoned] the booking could not be released");
      return NO;
    }
    // Paid, or released by somebody else, between the read and the write.
    if (((updated ?? []) as unknown[]).length === 0) return NO;

    await (deps.recordEvent ?? recordBookingEvent)({
      bookingId,
      channel: "system",
      event: "cancelled",
      // The visitor has no session: `anonymous`, as the form's own lines.
      actorRole: "anonymous",
      summary: RELEASE_SUMMARY,
    });
    try {
      await (deps.removeFromCalendars ?? removeBookingFromCalendars)(bookingId);
    } catch {
      // Fail-open: the hour is already free in the database.
    }
    return { released: true };
  } catch (error) {
    console.error(
      "[releaseAbandoned] unexpected failure",
      error instanceof Error ? error.message : "unknown",
    );
    return NO;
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

export async function releaseAbandonedCore(
  raw: unknown,
  deps: ReleaseDeps = {},
): Promise<ReleaseResult> {
  try {
    const parsed = releaseSchema.safeParse(raw);
    if (!parsed.success) return NO;

    // The brake is per caller. Without an address there is nobody to count.
    const caller = callerKey(deps.visitor?.ip);
    if (caller && !(deps.brake ?? sharedBrake).take(caller)) return NO;

    // A known id proves nothing: this browser must hold the claim. Checked
    // before any read, so an id that is not hers costs the database nothing.
    const bookingId = parsed.data.bookingId.toLowerCase();
    if (!holdsClaim(deps.visitor?.claims, bookingId)) return NO;

    const db = deps.db ?? getAdminClient().database;
    let expired = false;
    const clock: Clock = { expired: () => expired, began: false };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const over = new Promise<typeof TIMED_OUT>((resolve) => {
      timer = setTimeout(() => {
        expired = true;
        resolve(TIMED_OUT);
      }, deps.deadlineMs ?? RELEASE_DEADLINE_MS);
    });
    const running = work(db, bookingId, deps, clock);
    try {
      const answer = await Promise.race([running, over]);
      if (answer !== TIMED_OUT) return answer;
    } finally {
      clearTimeout(timer);
    }

    // Answered at the deadline so the page's queue moves. A write that was
    // begun is not abandoned to a promise the platform may kill with the
    // response: it is held open, for a bounded time.
    console.error("[releaseAbandoned] ran out of time; answered without it");
    if (clock.began) {
      let release = () => {};
      const grace = new Promise<void>((resolve) => {
        const handle = setTimeout(resolve, deps.graceMs ?? RELEASE_GRACE_MS);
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
    return NO;
  } catch {
    return NO;
  }
}
