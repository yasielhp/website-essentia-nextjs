import { readAllPages } from "@/lib/campaigns/paged-read";
import { isLiveBookingStatus } from "@/lib/coupons/live-use";
import { getAdminClient } from "@/lib/insforge-admin";
import type {
  PromoCouponFacts,
  PromoCouponReading,
  PromoSnapshot,
  PromoWindowEntry,
} from "./public";
import { readPromoWindowsStrict } from "./read";
import { PROMO_LOCALES, isPromoTextComplete, type PromoModal } from "./schema";
import { promoDatesState } from "./window";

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
 * failure is one of: the windows could not be read (`readPromoWindowsStrict`),
 * a coupon could not be read, its uses could not be read. A window that names
 * a coupon reads it (the tables are in the live database, applied 2026-11-28);
 * should one go missing, that read is the second of those, and costs the
 * visitor nothing: the route answers "no window", kept fifteen seconds at the
 * CDN and never in the data cache.
 *
 * WHICH WINDOWS ARE KEPT: those switched on (the reader asks only for them)
 * that have some language written and had NOT ENDED when this ran, both ends
 * inclusive as everywhere (`promoDatesState`). A window that has ended can
 * never show again from this snapshot, so it is not kept, and its coupon is
 * not read. Which of the kept ones is open NOW is the route's question, asked
 * per request.
 *
 * WHEN THE TABLES OF COUPONS ARE TOUCHED AT ALL: only for a kept window that
 * names a coupon, WHETHER OR NOT IT HAS STARTED. The start is the clock's
 * question and is asked of the snapshot on every request
 * (`decidePublicPromo`); a window that starts in ten minutes must show at its
 * start from the snapshot it was kept in, so its coupon is read ahead of time.
 * A window that is switched off, has neither language written, has ended or
 * names no coupon never reads them, so a missing table cannot hurt it. Two
 * windows that name the same code read it once.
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
 * Whether this window is one that may still show: switched on, with some
 * language written, and not ended at `now`. Its START is NOT asked here: the
 * snapshot is kept for a minute and a window that begins in that minute has
 * to be ready.
 */
function mayStillShow(setting: PromoModal, now: Date): boolean {
  return (
    setting.enabled === true &&
    PROMO_LOCALES.some((locale) =>
      isPromoTextComplete(setting.content[locale]),
    ) &&
    promoDatesState(setting, now) !== "ended"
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
  deps: { db?: Db; now?: () => Date } = {},
): Promise<PromoSnapshot> {
  const read = await readPromoWindowsStrict(deps.db);
  if (!read.ok)
    throw new Error("[promo] the welcome windows could not be read");
  const now = (deps.now ?? (() => new Date()))();
  const kept = read.windows.filter(({ setting }) => mayStillShow(setting, now));

  // One read per code, in order, however many windows name it; a read that
  // fails throws out of here, as every failure must.
  let db: Db | undefined = deps.db;
  const readings = new Map<string, PromoCouponReading>();
  const windows: PromoWindowEntry[] = [];
  for (const { id, setting } of kept) {
    const code = setting.couponCode;
    let coupon: PromoCouponReading = { kind: "unread" };
    if (code !== null) {
      db ??= getAdminClient().database;
      coupon = readings.get(code) ?? (await readCouponReading(db, code));
      readings.set(code, coupon);
    }
    windows.push({ id, setting, coupon });
  }
  return { windows };
}
