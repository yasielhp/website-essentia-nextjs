import { heldEur } from "@/lib/payments/ledger";
import {
  asAdmin,
  COUPON_CALL_DEADLINE_MS,
  type AdminCall,
  type AdminReadFailure,
} from "./admin-call";
import {
  describeEligibilityKey,
  parseEligibility,
  type CouponEligibility,
  type EligibilityKey,
} from "./eligibility";
import { couponIdSchema } from "./input";
import { isLiveBookingStatus } from "./live-use";
import { eurosToCents } from "./rules";
import type { CouponRow } from "./types";

/**
 * What the dashboard reads about coupons: the list, one coupon, and the uses
 * of one. SERVER ONLY, and for administrators only, through the same door as
 * the writes (`asAdmin`, with its deadline and its failure keys): even the
 * list is behind it, because a coupon's uses carry customers' addresses.
 *
 * Money is in CENTS here too (`discountValue` of a fixed coupon, the amounts
 * of a use): the screen formats it. Field names are camelCase and the same as
 * the form's input (`couponInputSchema`), so what is read can be sent back by
 * the edit form as it came.
 *
 * A USE COUNTS WHILE ITS BOOKING IS NOT `cancelled`, the predicate of
 * `reserve_coupon` (the lock) and of the judge (`validate.ts`), so what the
 * dashboard shows is what decides whether the next client gets the coupon. A
 * use whose booking cannot be seen counts: the doubt goes against the coupon,
 * as it does in the judge. `usesLeft` is never negative: a booking that comes
 * back to life after the cron cancelled it brings its use back and can leave a
 * coupon one over its limit (the migration says so), and the screen must not
 * show "-1 left".
 *
 * Nothing here writes. The reads are the plain `from(...).select(...)` form on
 * purpose: `coupons-writes.test.ts` reads the source and counts any builder
 * kept in a variable as a write.
 */

/**
 * Why a read failed. `too_large`: a table is longer than a read can hold (past
 * 10 000 rows `readAllPages` refuses instead of answering with a cut list), so
 * retrying will not help; the screen says so and the list must be narrowed or
 * the read built differently. It is NOT a transient failure like `failed`.
 */
export type CouponReadError = AdminReadFailure | "invalid" | "not_found";

/** One coupon as the dashboard shows it. */
export type CouponView = {
  id: string;
  code: string;
  name: string;
  discountType: "percent" | "fixed";
  /** A percent (1..99), or CENTS when the coupon is fixed. */
  discountValue: number;
  serviceIds: string[];
  tierIds: string[];
  startsAt: string | null;
  endsAt: string | null;
  maxRedemptions: number | null;
  maxPerClient: number;
  /** What the form edits; null when the stored value cannot be read (it reaches nobody). */
  eligibility: CouponEligibility | null;
  /** The label key of the list: what the coupon is for. */
  eligibilityKey: EligibilityKey;
  /** Its segment of Campaigns no longer exists: the coupon reaches nobody and the screen warns. */
  segmentMissing: boolean;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  /** Live uses (see above). */
  uses: number;
  /** What is left of `maxRedemptions`, never negative; null when there is no limit. */
  usesLeft: number | null;
};

/** One use of a coupon, a photo of the moment the checkout opened. */
export type CouponUse = {
  id: string;
  bookingId: string;
  email: string;
  /** The code at the time (a coupon's code cannot change once it has uses). */
  code: string;
  listCents: number;
  discountCents: number;
  finalCents: number;
  createdAt: string;
  /** The booking's status now; null when it cannot be seen. */
  bookingStatus: string | null;
  /** Counts toward the coupon's uses: false only when the booking is cancelled. */
  live: boolean;
};

export type CouponListReply =
  { ok: true; coupons: CouponView[] } | { ok: false; error: AdminReadFailure };

/**
 * What a coupon has given and brought in, over ALL its live uses (not only
 * the 500 the list shows), in cents:
 *  - `uses`: live uses, the same number as `CouponView.uses`;
 *  - `discountCents`: what the coupon took off, summed over those uses;
 *  - `paidCents`: what those bookings HOLD today, the contact page's own
 *    rule (`heldEur`): what was paid, less what was returned. A part refund
 *    already lowered the booking's `amount_paid_eur`; a booking marked
 *    refunded holds nothing; a booking nobody can see holds nothing; never
 *    negative.
 */
export type CouponUsesTotals = {
  uses: number;
  discountCents: number;
  paidCents: number;
};
export type CouponReply =
  { ok: true; coupon: CouponView } | { ok: false; error: CouponReadError };
export type CouponUsesReply =
  | {
      ok: true;
      /** Newest first, at most `COUPON_USES_LIMIT`. */
      uses: CouponUse[];
      /** There are more than the list shows. */
      truncated: boolean;
      /** Over every live use, whatever `truncated` says. */
      totals: CouponUsesTotals;
    }
  | { ok: false; error: CouponReadError };

/** The most uses one call returns. */
export const COUPON_USES_LIMIT = 500;

const COUPON_COLUMNS =
  "id, code, name, discount_type, discount_value, service_ids, tier_ids, starts_at, ends_at, max_redemptions, max_per_client, eligibility, active, created_at, updated_at";

type StoredCoupon = CouponRow & { created_at: string; updated_at: string };

/** The booking embedded in a redemption: one object, an array, or nothing. */
type Embedded<Columns extends object = { status: string | null }> =
  Columns | Columns[] | null | undefined;

const bookingOf = <Columns extends object>(
  embedded: Embedded<Columns>,
): Columns | null => (Array.isArray(embedded) ? embedded[0] : embedded) ?? null;

const statusOf = (embedded: Embedded): string | null =>
  bookingOf(embedded)?.status ?? null;

/** The one predicate (`live-use.ts`): a use counts unless its booking is cancelled. */
const isLiveUse = (embedded: Embedded): boolean =>
  isLiveBookingStatus(statusOf(embedded));

/** An instant as UTC text, whatever the database printed; unreadable stays as it came. */
function instant(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const at = Date.parse(value);
  return Number.isNaN(at) ? value : new Date(at).toISOString();
}

const listOf = (value: unknown): string[] =>
  Array.isArray(value) ? (value as string[]) : [];

type RedemptionRef = {
  coupon_id: string;
  bookings: Embedded;
};

/**
 * Live uses per coupon, from ONE paged read of the redemptions (the database
 * never answers more than a thousand rows at a time, so a plain read would
 * quietly be short): of the one coupon when `only` is given, of all otherwise.
 * The order is the id's, a total one, so no page repeats or skips a row.
 */
async function liveUsesByCoupon(
  call: AdminCall,
  only: string | null,
): Promise<Map<string, number>> {
  const { db } = call;
  const rows = await call.paged<RedemptionRef>(
    "read the uses",
    "the uses",
    (from, to) =>
      only === null
        ? db
            .from("coupon_redemptions")
            .select("coupon_id, bookings(status)")
            .order("id", { ascending: true })
            .range(from, to)
        : db
            .from("coupon_redemptions")
            .select("coupon_id, bookings(status)")
            .eq("coupon_id", only)
            .order("id", { ascending: true })
            .range(from, to),
  );
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (!isLiveUse(row.bookings)) continue;
    counts.set(row.coupon_id, (counts.get(row.coupon_id) ?? 0) + 1);
  }
  return counts;
}

/** Of these segments' ids, the ones that still exist (lower case). */
async function existingSegments(
  call: AdminCall,
  ids: string[],
): Promise<Set<string>> {
  const found = new Set<string>();
  // A hundred at a time: the ids travel in the address of the request.
  for (let i = 0; i < ids.length; i += 100) {
    const rows = await call.rows(
      "read the segments",
      call.db
        .from("campaign_segments")
        .select("id")
        .in("id", ids.slice(i, i + 100)),
    );
    for (const row of Array.isArray(rows) ? rows : []) {
      found.add(String((row as { id: string }).id).toLowerCase());
    }
  }
  return found;
}

/**
 * The views of some coupons, with their live uses and whether the segment each
 * one names still exists. A read that fails fails the whole call: a segment
 * that could not be looked up must not be shown as missing, nor a count as
 * zero.
 */
async function viewsOf(
  call: AdminCall,
  rows: StoredCoupon[],
  only: string | null,
): Promise<CouponView[]> {
  if (rows.length === 0) return [];
  const uses = await liveUsesByCoupon(call, only);

  const parsed = rows.map((row) => parseEligibility(row.eligibility));
  const wanted = new Set<string>();
  for (const eligibility of parsed) {
    if (eligibility?.kind === "segment") wanted.add(eligibility.segmentId);
  }
  const segments = await existingSegments(call, [...wanted]);

  return rows.map((row, index) => {
    const eligibility = parsed[index] ?? null;
    const used = uses.get(row.id) ?? 0;
    const max = row.max_redemptions;
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      discountType: row.discount_type,
      discountValue: row.discount_value,
      serviceIds: listOf(row.service_ids),
      tierIds: listOf(row.tier_ids),
      startsAt: instant(row.starts_at),
      endsAt: instant(row.ends_at),
      maxRedemptions: max,
      maxPerClient: row.max_per_client,
      eligibility,
      eligibilityKey: describeEligibilityKey(eligibility),
      segmentMissing:
        eligibility?.kind === "segment" && !segments.has(eligibility.segmentId),
      active: row.active === true,
      createdAt: instant(row.created_at) ?? "",
      updatedAt: instant(row.updated_at) ?? "",
      uses: used,
      usesLeft: max === null ? null : Math.max(0, max - used),
    };
  });
}

type Options = { deadlineMs?: number };

/** Every coupon, newest first, with its live uses. */
export async function listCouponsCore(
  accessToken: string | null,
  { deadlineMs = COUPON_CALL_DEADLINE_MS }: Options = {},
): Promise<CouponListReply> {
  const run = await asAdmin(
    accessToken,
    deadlineMs,
    "list the coupons",
    async (call) => {
      const { db } = call;
      const rows = await call.paged<StoredCoupon>(
        "read the coupons",
        "the coupons",
        (from, to) =>
          db
            .from("coupons")
            .select(COUPON_COLUMNS)
            .order("created_at", { ascending: false })
            .order("id", { ascending: true })
            .range(from, to),
      );
      return viewsOf(call, rows, null);
    },
  );
  return run.done
    ? { ok: true, coupons: run.value }
    : { ok: false, error: run.error };
}

/** One coupon, with the same counts as the list. */
export async function getCouponCore(
  accessToken: string | null,
  couponId: unknown,
  { deadlineMs = COUPON_CALL_DEADLINE_MS }: Options = {},
): Promise<CouponReply> {
  const run = await asAdmin(
    accessToken,
    deadlineMs,
    "read the coupon",
    async (call): Promise<CouponReply> => {
      const id = couponIdSchema.safeParse(couponId);
      if (!id.success) return { ok: false, error: "invalid" };
      const row = (await call.rows(
        "read the coupon",
        call.db
          .from("coupons")
          .select(COUPON_COLUMNS)
          .eq("id", id.data)
          .maybeSingle(),
      )) as StoredCoupon | null;
      if (!row) return { ok: false, error: "not_found" };
      const [coupon] = await viewsOf(call, [row], row.id);
      return { ok: true, coupon: coupon! };
    },
  );
  return run.done ? run.value : { ok: false, error: run.error };
}

type StoredUse = {
  id: string;
  booking_id: string;
  email: string;
  code: string;
  list_cents: number;
  discount_cents: number;
  final_cents: number;
  created_at: string;
  bookings: Embedded;
};

/** The columns of a booking the totals need. */
type PaidBooking = {
  status: string | null;
  payment_status: string | null;
  amount_paid_eur: number | string | null;
};

type TotalsRow = {
  discount_cents: number;
  bookings: Embedded<PaidBooking>;
};

/**
 * The totals of a coupon over ALL its live uses, from a paged read of its own
 * (the display list is cut at 500 and must not be what the totals add up). A
 * use of a cancelled booking adds nothing, whatever it held: it is not a use.
 */
async function totalsOf(
  call: AdminCall,
  couponId: string,
): Promise<CouponUsesTotals> {
  const { db } = call;
  const rows = await call.paged<TotalsRow>(
    "read the totals of the coupon",
    "the totals",
    (from, to) =>
      db
        .from("coupon_redemptions")
        .select(
          "id, discount_cents, bookings(status, payment_status, amount_paid_eur)",
        )
        .eq("coupon_id", couponId)
        .order("id", { ascending: true })
        .range(from, to),
  );
  const totals: CouponUsesTotals = { uses: 0, discountCents: 0, paidCents: 0 };
  for (const row of rows) {
    const booking = bookingOf(row.bookings);
    if (!isLiveBookingStatus(booking?.status)) continue;
    totals.uses += 1;
    const discount = Number(row.discount_cents);
    if (Number.isSafeInteger(discount) && discount > 0) {
      totals.discountCents += discount;
    }
    if (booking) {
      const held = eurosToCents(heldEur(booking));
      if (Number.isSafeInteger(held) && held > 0) totals.paidCents += held;
    }
  }
  return totals;
}

/**
 * The uses of one coupon, newest first, 500 at most. It asks for one more than
 * it returns, so `truncated` says there were more and the list is never cut
 * without the screen being told. A cancelled booking's use is in the list
 * (marked `live: false`): it is the history, and it no longer counts. The
 * totals are a separate read over every live use (see `totalsOf`).
 */
export async function listCouponUsesCore(
  accessToken: string | null,
  couponId: unknown,
  { deadlineMs = COUPON_CALL_DEADLINE_MS }: Options = {},
): Promise<CouponUsesReply> {
  const run = await asAdmin(
    accessToken,
    deadlineMs,
    "list the uses of the coupon",
    async (call): Promise<CouponUsesReply> => {
      const id = couponIdSchema.safeParse(couponId);
      if (!id.success) return { ok: false, error: "invalid" };
      const { db } = call;

      // No coupon is not an empty list: the screen says which.
      const exists = await call.rows(
        "read the coupon",
        db.from("coupons").select("id").eq("id", id.data).maybeSingle(),
      );
      if (!exists) return { ok: false, error: "not_found" };

      const rows = (await call.rows(
        "read the uses",
        db
          .from("coupon_redemptions")
          .select(
            "id, booking_id, email, code, list_cents, discount_cents, final_cents, created_at, bookings(status)",
          )
          .eq("coupon_id", id.data)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(COUPON_USES_LIMIT + 1),
      )) as StoredUse[] | null;

      const found = rows ?? [];
      return {
        ok: true,
        truncated: found.length > COUPON_USES_LIMIT,
        uses: found.slice(0, COUPON_USES_LIMIT).map((row) => ({
          id: row.id,
          bookingId: row.booking_id,
          email: row.email,
          code: row.code,
          listCents: row.list_cents,
          discountCents: row.discount_cents,
          finalCents: row.final_cents,
          createdAt: instant(row.created_at) ?? "",
          bookingStatus: statusOf(row.bookings),
          live: isLiveUse(row.bookings),
        })),
        totals: await totalsOf(call, id.data),
      };
    },
  );
  return run.done ? run.value : { ok: false, error: run.error };
}
