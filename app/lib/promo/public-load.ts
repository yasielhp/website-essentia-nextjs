import { readAllPages } from "@/lib/campaigns/paged-read";
import { isLiveBookingStatus } from "@/lib/coupons/live-use";
import { getAdminClient } from "@/lib/insforge-admin";
import type {
  PromoCouponFacts,
  PromoCouponReading,
  PromoSnapshot,
} from "./public";
import { readPromoModalStrict } from "./read";
import { PROMO_LOCALES, isPromoTextComplete, type PromoModal } from "./schema";

/**
 * Reads what the public route of the promotional window keeps
 * (`PromoSnapshot`). SERVER ONLY (the service key), READ ONLY: the only calls
 * of the database in here are `from(...).select(...)`, and a test
 * (`public-load.test.ts`) fails if this module, or anything it imports from the
 * window's own folder, writes.
 *
 * IT THROWS WHEN IT CANNOT READ, and that is the point: the route keeps what
 * this function returns for a minute and keeps nothing when it throws, so a
 * blink of the database is never "off" for a minute in the data cache. Every
 * failure is one of: the setting could not be read (`readPromoModalStrict`),
 * the coupon could not be read, its uses could not be read. A window that names
 * a coupon reads it (the tables are in the live database, applied 2026-11-28);
 * should one go missing, that read is the second of those, and costs the
 * visitor nothing: the route answers "no window", kept fifteen seconds at the
 * CDN and never in the data cache.
 *
 * WHEN THE TABLES OF COUPONS ARE TOUCHED AT ALL: only for a window that is
 * switched on, has some language written and names a coupon, WHATEVER ITS
 * DATES. The dates are the clock's question and are asked of the snapshot on
 * every request (`decidePublicPromo`); a window that starts in ten minutes must
 * show at its start from the snapshot it was kept in, so its coupon is read
 * ahead of time. A window that is switched off, has neither language written
 * or names no coupon never reads them, so a missing table cannot hurt it.
 *
 * THE COUPON IS READ BY ITS CODE, with the columns the public answer needs and
 * its id (used to count and not kept). The USES are counted as the dashboard,
 * the judge and `reserve_coupon` count them: a use counts while its booking is
 * not `cancelled` (`isLiveBookingStatus`), and one whose booking cannot be seen
 * counts, so the doubt goes against announcing. They are counted only when the
 * coupon has a limit.
 *
 * The queries are written out in full on purpose (the table's name as a plain
 * string right before `.select`, no builder kept in a variable, no table name
 * in a constant): the guardian of the coupon tables (`coupons-writes.test.ts`)
 * reads the source for exactly that shape, comments included.
 */

type Db = ReturnType<typeof getAdminClient>["database"];

/** The columns of a coupon the public answer is made of, plus the id that finds its uses. */
type StoredCoupon = Omit<PromoCouponFacts, "liveUses"> & { id: string };

/** The booking embedded in a use: one object, an array, or nothing. */
type UseRow = {
  bookings: { status: string | null } | { status: string | null }[] | null;
};

/**
 * Whether this window is one that may show some day soon: switched on, with
 * some language written. Its dates are NOT asked here: the snapshot is kept
 * for a minute and a window that begins in that minute has to be ready.
 */
function isLive(setting: PromoModal): boolean {
  return (
    setting.enabled === true &&
    PROMO_LOCALES.some((locale) => isPromoTextComplete(setting.content[locale]))
  );
}

async function readCoupon(db: Db, code: string): Promise<StoredCoupon | null> {
  const { data, error } = await db
    .from("coupons")
    .select(
      "id, code, active, starts_at, ends_at, discount_type, discount_value, max_redemptions",
    )
    .eq("code", code)
    .maybeSingle();
  if (error)
    throw new Error(`[promo] the coupon could not be read: ${error.message}`);
  return (data as StoredCoupon | null) ?? null;
}

/** Uses that still count, from one paged read of the coupon's redemptions. */
async function countLiveUses(db: Db, couponId: string): Promise<number> {
  const rows = await readAllPages<UseRow>("[promo] uses", (from, to) =>
    db
      .from("coupon_redemptions")
      .select("id, bookings(status)")
      .eq("coupon_id", couponId)
      .order("id", { ascending: true })
      .range(from, to),
  );
  return rows.filter((row) => {
    const booking = Array.isArray(row.bookings)
      ? row.bookings[0]
      : row.bookings;
    return isLiveBookingStatus(booking?.status);
  }).length;
}

async function readCouponReading(
  db: Db,
  code: string,
): Promise<PromoCouponReading> {
  const stored = await readCoupon(db, code);
  if (stored === null) return { kind: "missing" };
  const limited = stored.max_redemptions !== null;
  // Each field is named: the id and anything else the row carried stay here.
  const facts: PromoCouponFacts = {
    code: stored.code,
    active: stored.active,
    starts_at: stored.starts_at,
    ends_at: stored.ends_at,
    discount_type: stored.discount_type,
    discount_value: stored.discount_value,
    max_redemptions: stored.max_redemptions,
    liveUses: limited ? await countLiveUses(db, stored.id) : 0,
  };
  return { kind: "found", facts };
}

export async function loadPromoSnapshot(
  deps: { db?: Db } = {},
): Promise<PromoSnapshot> {
  const read = await readPromoModalStrict(deps.db);
  if (!read.ok)
    throw new Error("[promo] the promotional window could not be read");
  const { setting } = read;
  if (setting.couponCode === null || !isLive(setting)) {
    return { setting, coupon: { kind: "unread" } };
  }
  const db = deps.db ?? getAdminClient().database;
  return { setting, coupon: await readCouponReading(db, setting.couponCode) };
}
