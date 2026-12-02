import { getAdminClient } from "@/lib/insforge-admin";
import { eurosToCents, publicReasonOf } from "./rules";
import { readOnlineDiscountPercent, readOnlyDatabase } from "./preview";
import { judgeCoupon, toPublicVerdict } from "./validate";
import type { JudgeDeps, JudgeInput } from "./validate";
import type { CouponVerdict, PublicCouponReason } from "./types";

/**
 * Asks the judge about ONE BOOKING's coupon and says what to do with the
 * answer: the part that the last step of the form (`confirmPublicBookingCore`)
 * and `setBookingCoupon` have in common, so both build the question from the
 * booking's own data the same way and read the answer the same way.
 *
 * SERVER ONLY, and READ ONLY: every read of the call goes through
 * `readOnlyDatabase` (the facade of `preview.ts`, which has `select` and
 * nothing else), so a write added anywhere in the call tree (here, in the
 * judge, in the loader of her history) throws instead of running.
 * `preview.test.ts` scans this module's sources too, for the same reason it
 * scans the preview's: they run for visitors who have no session.
 *
 * What the caller hands over, and what it must NOT:
 *  - `priceEur` is the session type's web price READ FROM `service_tiers`
 *    (`price_eur`, else the centre's, the very expression the checkout
 *    prices with), never a number from a request. It is turned into cents
 *    here, once, by `eurosToCents`.
 *  - `email` is the address the BOOKING carries (the one `reserve_coupon`
 *    will insist on at the checkout), not whatever the request says: a
 *    "new clients" coupon must be judged on the address that will hold the
 *    use.
 *  - `bookingId` only for a booking this browser holds the claim of (`holdsClaim`)
 *    that is a draft or pending one, of that same address (see `JudgeInput`):
 *    the judge leaves its own redemption out of the usage counts and uses it
 *    for nothing else.
 *
 * Everything fails closed and nothing throws: whatever cannot be read or does
 * not add up is `refused` with `could_not_check`, which costs the client the
 * discount and never the centre a wrong one.
 */

type Db = ReturnType<typeof getAdminClient>["database"];

/** What a test may stand in for. The form never sends any of this. */
export type BookingCouponDeps = {
  /** The database for every read, behind `readOnlyDatabase`. */
  db?: Db;
  judge?: (input: JudgeInput, deps: JudgeDeps) => Promise<CouponVerdict>;
  /** The judge's own stand-in for the buyer's history (see `validate.ts`). */
  loadFacts?: JudgeDeps["loadFacts"];
};

export type BookingCouponAsk = {
  /** What was typed or stored by the browser: the judge normalises it. */
  code: string;
  serviceId: string;
  tierId: string;
  /** The session type's web price in euros, as the table holds it. */
  priceEur: unknown;
  email: string | null;
  bookingId: string | null;
  now: Date;
};

/**
 * What the answer means for the booking:
 *  - `attach`: the coupon is the one that makes the price, so the booking
 *    carries it (`bookings.coupon_id`) and the checkout reserves its use.
 *    It carries the three numbers the judge priced (list = discount + charge,
 *    in cents, checked by `decide`): the checkout hands them to
 *    `reserve_coupon` and charges `chargeCents`, so the figure that is
 *    reserved, written and charged is the one the judge computed and nobody
 *    prices it a second time. The form's last step and `setBookingCoupon`
 *    branch on `kind` and ignore them;
 *  - `beaten`: the coupon is valid but the online discount is the lower
 *    price, so the booking carries NO coupon and nothing is spent;
 *  - `refused`: why not, in the public words only (`PublicCouponReason`, never
 *    the team's reason).
 */
export type CouponDecision =
  | {
      kind: "attach";
      couponId: string;
      code: string;
      listCents: number;
      discountCents: number;
      chargeCents: number;
    }
  | { kind: "beaten" }
  | { kind: "refused"; reason: PublicCouponReason };

const PUBLIC_REASONS: ReadonlySet<string> = new Set<PublicCouponReason>([
  "invalid",
  "not_for_treatment",
  "not_for_booking",
  "needs_newsletter",
  "could_not_check",
]);

const refused = (reason: PublicCouponReason): CouponDecision => ({
  kind: "refused",
  reason,
});

/**
 * A price in euros as whole cents, or null when it is not a price a coupon can
 * work on. A `numeric` column can come back as text, so it goes through
 * `Number` and never straight to cents.
 */
export function listCentsOf(priceEur: unknown): number | null {
  if (typeof priceEur !== "number" && typeof priceEur !== "string") return null;
  const cents = eurosToCents(Number(priceEur));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

/**
 * The judge's verdict as a decision. The numbers are checked against what this
 * call priced (`listCents`), as the preview checks what it shows: whatever
 * does not add up is "could not check", never an attached coupon.
 */
export function decide(
  verdict: CouponVerdict,
  listCents: number,
): CouponDecision {
  // `toPublicVerdict` decides what leaves the server about a verdict; its
  // reason is checked again so a value this code does not know is the least
  // it can say.
  const shown = toPublicVerdict(verdict);
  if (!shown.ok) {
    return refused(
      PUBLIC_REASONS.has(shown.reason) ? shown.reason : "could_not_check",
    );
  }
  if (!verdict.ok) return refused(publicReasonOf("could_not_check"));

  const { chargeCents, couponDiscountCents, onlineDiscountCents } = shown;
  const whole = [chargeCents, couponDiscountCents, onlineDiscountCents].every(
    (cents) => Number.isSafeInteger(cents) && cents >= 0,
  );
  // The bank takes nothing at 0, and the three parts must be the list price
  // THIS call read.
  if (!whole || chargeCents <= 0 || shown.listCents !== listCents) {
    return refused("could_not_check");
  }

  if (
    shown.source === "coupon" &&
    couponDiscountCents > 0 &&
    onlineDiscountCents === 0 &&
    shown.couponBeaten === false
  ) {
    const couponId = verdict.coupon.id;
    return typeof couponId === "string" && couponId !== ""
      ? {
          kind: "attach",
          couponId,
          code: shown.code,
          listCents,
          discountCents: couponDiscountCents,
          chargeCents,
        }
      : refused("could_not_check");
  }
  // The online discount is the answer only when the coupon applied and lost
  // (`couponBeaten`). "none" (the coupon changed nothing) and anything
  // unknown fall to the refusal below.
  if (
    shown.source === "online" &&
    onlineDiscountCents > 0 &&
    couponDiscountCents === 0 &&
    shown.couponBeaten === true
  ) {
    return { kind: "beaten" };
  }
  return refused("could_not_check");
}

/**
 * Judges the coupon of a booking and decides. Never throws.
 *
 * Only reads: the online discount (`app_settings.payments`, 0 % when it
 * cannot be read) and whatever the judge reads. Nothing is written and no use
 * is reserved: that is the checkout's (`reserve_coupon`).
 */
export async function decideBookingCoupon(
  ask: BookingCouponAsk,
  deps: BookingCouponDeps = {},
): Promise<CouponDecision> {
  try {
    const listCents = listCentsOf(ask.priceEur);
    if (listCents === null) return refused("could_not_check");

    const db = readOnlyDatabase(deps.db ?? getAdminClient().database);
    const onlineDiscountPercent = await readOnlineDiscountPercent(db);

    const input: JudgeInput = {
      code: ask.code,
      serviceId: ask.serviceId,
      tierId: ask.tierId,
      listCents,
      onlineDiscountPercent,
      email: ask.email,
      now: ask.now,
    };
    // Only a booking the caller vouched for gets here; otherwise the key is
    // not there at all.
    if (ask.bookingId) input.bookingId = ask.bookingId;

    const verdict = await (deps.judge ?? judgeCoupon)(input, {
      db,
      loadFacts: deps.loadFacts,
    });
    return decide(verdict, listCents);
  } catch (error) {
    // Never the exception itself: it may name a table or a column. The log
    // has the message and nothing of the visitor's input.
    console.error(
      "[bookingCoupon] could not judge the coupon",
      error instanceof Error ? error.message : "unknown",
    );
    return refused("could_not_check");
  }
}
