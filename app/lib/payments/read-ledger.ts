import { readGiftChanges } from "@/lib/gifts/changes";
import { getAdminClient } from "@/lib/insforge-admin";
import { selectInChunks } from "@/lib/chunk-ids";
import {
  bonusRow,
  bookingRow,
  giftRows,
  isLedgerBooking,
  membershipRow,
  newestFirst,
  registrationRow,
  type BonusSource,
  type BookingSource,
  type CouponUseSource,
  type GiftSource,
  type MembershipSource,
  type UnifiedRow,
} from "./ledger-rows";

/**
 * Reads the whole ledger. SERVER ONLY (the service key: the bonus and gift
 * card tables are closed to the browser); the caller has already decided who
 * is asking. The screen and `list_transactions` both read through here.
 */

/** One request's rows: the database answers no more than 1000. */
const PAGE = 1000;
/** The most rows of each kind, so a runaway table cannot stall a screen. */
export const LEDGER_CAP = 20_000;

/** A range of days by the day each line was created or bought, inclusive (UTC). */
export type LedgerRange = { from?: string; to?: string };

export type Ledger = { rows: UnifiedRow[]; truncated: boolean };

const BOOKING_COLUMNS =
  "id, contact_id, service_id, service_title, duration, first_name, last_name, email, created_by_role, date, status, payment_status, payment_mode, price_eur, amount_paid_eur, balance_settled_method, stripe_session_id, coupon_id, created_at";

type Page = PromiseLike<{ data: unknown; error: unknown }>;

type Query = ReturnType<
  ReturnType<ReturnType<typeof getAdminClient>["database"]["from"]>["select"]
>;

export async function readLedger(range: LedgerRange = {}): Promise<Ledger> {
  const db = getAdminClient().database;
  let truncated = false;

  async function all<T>(page: (from: number, to: number) => Page) {
    const rows: T[] = [];
    for (let start = 0; start < LEDGER_CAP; start += PAGE) {
      const { data, error } = await page(start, start + PAGE - 1);
      if (error) {
        const { code, message } = error as { code?: string; message?: string };
        throw new Error(`Could not read the ledger: ${code ?? ""} ${message}`);
      }
      const got = (data ?? []) as T[];
      rows.push(...got);
      if (got.length < PAGE) return rows;
    }
    truncated = true;
    return rows;
  }

  const start = range.from ? `${range.from}T00:00:00Z` : null;
  const end = range.to ? `${range.to}T23:59:59.999Z` : null;

  /** The range, newest first, one page of it. */
  function dated(query: Query, a: number, b: number): Page {
    let ranged = query;
    if (start) ranged = ranged.gte("created_at", start);
    if (end) ranged = ranged.lte("created_at", end);
    return ranged
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(a, b);
  }

  type Registration = {
    id: string;
    contact_id: string | null;
    created_at: string | null;
    contacts?: { first_name: string | null; last_name: string | null } | null;
    races?: { title: string | null } | null;
    education_sessions?: { title: string | null } | null;
  };

  const [bookings, bonuses, memberships, races, courses, gifts] =
    await Promise.all([
      all<BookingSource>((a, b) =>
        dated(db.from("bookings").select(BOOKING_COLUMNS), a, b),
      ),
      all<BonusSource & { created_by: string | null }>((a, b) =>
        dated(
          db.from("contact_bonuses").select(
            // Every column: naming `voided_at` would fail the ledger on a
            // database that does not have it yet.
            "*, service_tiers(label), contacts(first_name, last_name, email)",
          ),
          a,
          b,
        ),
      ),
      all<MembershipSource>((a, b) =>
        dated(
          db
            .from("memberships")
            // Its own name: the table has no `contact_id` nor any relation to
            // `contacts`, and asking for either fails the whole ledger.
            .select(
              "id, plan, status, start_date, created_at, first_name, last_name",
            ),
          a,
          b,
        ),
      ),
      all<Registration>((a, b) =>
        dated(
          db
            .from("race_registrations")
            .select(
              "id, contact_id, created_at, races(title), contacts(first_name, last_name)",
            ),
          a,
          b,
        ),
      ),
      all<Registration>((a, b) =>
        dated(
          db
            .from("education_registrations")
            .select(
              "id, contact_id, created_at, education_sessions(title), contacts(first_name, last_name)",
            ),
          a,
          b,
        ),
      ),
      // A card's lines have their own days (paid, changed, redeemed), so the range
      // is applied to the lines, below.
      all<GiftSource>((a, b) =>
        db
          .from("gift_cards")
          .select(
            "id, status, treatment_name, price_cents, amount_paid_cents, paid_method, sender_name, sender_email, recipient_name, recipient_email, paid_at, redeemed_at, redeemed_booking_id",
          )
          .in("status", ["paid", "delivered", "redeemed", "cancelled"])
          .order("paid_at", { ascending: false })
          .order("id", { ascending: true })
          .range(a, b),
      ),
    ]);

  const listed = bookings.filter(isLedgerBooking);
  const uses = await selectInChunks<CouponUseSource, { message: string }>(
    listed.filter((b) => b.coupon_id).map((b) => b.id),
    (ids) =>
      db
        .from("coupon_redemptions")
        .select("booking_id, code, list_cents, discount_cents, final_cents")
        .in("booking_id", ids),
  );
  if (uses.error) throw new Error("Could not read the ledger.");
  const useOf = new Map((uses.data ?? []).map((u) => [u.booking_id, u]));

  // A bonus bought online came from the website; one added by hand carries the
  // role of whoever added it, as a booking does.
  const sellers = await selectInChunks<
    { id: string; role: string },
    { message: string }
  >(
    bonuses.flatMap((b) => (b.created_by ? [b.created_by] : [])),
    (ids) => db.from("profiles").select("id, role").in("id", ids),
  );
  const roleOf = new Map((sellers.data ?? []).map((p) => [p.id, p.role]));

  const changesOf = Map.groupBy(
    await readGiftChanges(
      db,
      gifts.map(({ id }) => id),
    ),
    (change) => change.gift_card_id,
  );

  const inRange = (row: UnifiedRow) =>
    (!start || (row.created_at ?? "").slice(0, 10) >= range.from!) &&
    (!end || (row.created_at ?? "").slice(0, 10) <= range.to!);

  const rows: UnifiedRow[] = [
    ...listed.map((b) => bookingRow(b, useOf.get(b.id))),
    ...bonuses.map((b) =>
      bonusRow(
        b,
        b.paid_method === "online"
          ? "anonymous"
          : ((b.created_by && roleOf.get(b.created_by)) ?? "admin"),
      ),
    ),
    ...memberships.map(membershipRow),
    ...races.map((r) =>
      registrationRow("race", { ...r, title: r.races?.title ?? null }),
    ),
    ...courses.map((r) =>
      registrationRow("education", {
        ...r,
        title: r.education_sessions?.title ?? null,
      }),
    ),
    ...gifts.flatMap((g) => giftRows(g, changesOf.get(g.id))).filter(inRange),
  ];
  return { rows: newestFirst(rows), truncated };
}
