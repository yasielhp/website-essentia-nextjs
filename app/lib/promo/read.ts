import { getAdminClient } from "@/lib/insforge-admin";
import {
  asAdmin,
  COUPON_CALL_DEADLINE_MS,
  type AdminFailure,
} from "@/lib/coupons/admin-call";
import type { ReadHandle } from "@/lib/coupons/read";
import { PROMO_SETTING_KEY } from "./constants";
import { defaultPromoModal, parsePromoModal, type PromoModal } from "./schema";

/**
 * Reading the promotional window. SERVER ONLY (the service key). There are
 * three readers, because they answer different questions:
 *
 *  - `readPromoModal()`: WHAT THE SITE SHOWS. Public in effect (the route of
 *    the window serves it to anybody), so it reads the way `readPaymentSettings`
 *    does and for the same reason: a missing row, a value that is not a window,
 *    a read the database refused and one that threw all come back as the
 *    default, which is a window that is SWITCHED OFF. A bad edit or an outage
 *    can only cost the visitors a window, never break a page, and never show
 *    one that was not meant to be. It never throws. The price of that kindness
 *    is that "the read failed" and "it is off" look the same to the caller: a
 *    cache that holds this answer holds a blip for as long as it lives.
 *
 *  - `readPromoModalStrict()`: WHAT THE PUBLIC ROUTE CACHES. Like the first, it
 *    needs no session, but it must tell "off" from "unreadable" (see its own
 *    comment), because what it reads is kept for a minute (`PROMO_REVALIDATE_SECONDS`).
 *
 *  - `readPromoModalForAdmin(token)`: WHAT THE PAGE EDITS. Administrators
 *    only, through the same door as every coupon call (`asAdmin`: the role
 *    check, one clock of eight seconds, failures said without their why). Here
 *    a failed read must NOT look like an empty setting: the page would open on
 *    the default and an administrator who then saved would replace the real
 *    window with a blank one. So it answers `ok: false` on any failure, and
 *    tells apart a setting never saved (`updatedAt: null`, the screen opens on
 *    the default and a first save only lands while there is still no row) from
 *    one that is saved but cannot be read (`unreadable`: the screen opens on
 *    the default too, says so, and a save is held to the row's `updatedAt`).
 *
 * `readPromoModalOver(call)` is the body of the third, apart from its door: the
 * assistants' tool `get_welcome_window` calls it too, through the MCP role table
 * (`defineTool`), with a plain handle (`app/lib/mcp/read-handle.ts`).
 *
 * Nothing here writes.
 */

export async function readPromoModal(): Promise<PromoModal> {
  try {
    const { data, error } = await getAdminClient()
      .database.from("app_settings")
      .select("value")
      .eq("key", PROMO_SETTING_KEY)
      .maybeSingle();
    if (error) {
      console.error("[promo] the promotional window is unreadable:", error);
      return defaultPromoModal();
    }
    const value = (data as { value: unknown } | null)?.value;
    return parsePromoModal(value) ?? defaultPromoModal();
  } catch (error) {
    console.error("[promo] the promotional window is unreadable:", error);
    return defaultPromoModal();
  }
}

/** What the public route asks of the setting (`readPromoModalStrict`). */
export type PromoStrictReply =
  { ok: true; setting: PromoModal } | { ok: false };

type PromoDb = ReturnType<typeof getAdminClient>["database"];

/**
 * The reader of the PUBLIC route, the one that tells "it is off" from "it could
 * not be read" (`readPromoModal` cannot: both come back as the default).
 *
 * The route caches what it reads for a minute, and a cache that held "off"
 * because the database blinked once would hold the blink for as long as it
 * lives. So here:
 *
 *  - a row that is not there, or whose value is not a window (a hand-edited
 *    row, a shape an older build wrote), is a STABLE state and answers
 *    `ok: true` with the default, which is a window that is switched off: it
 *    may be kept;
 *  - a database error or a client that throws is `ok: false`, which the route
 *    must NOT keep.
 *
 * It does not return the row's `updated_at`: the version a visitor's "closed"
 * is stored under is a hash of what the window SAYS (`version.ts`), because
 * `updated_at` moves on every save, a toggle or a new delay included, and would
 * show the window again to everyone who already closed it.
 *
 * Nothing here writes. `db` is a parameter so a test can hand over a fake.
 */
export async function readPromoModalStrict(
  db?: PromoDb,
): Promise<PromoStrictReply> {
  try {
    const { data, error } = await (db ?? getAdminClient().database)
      .from("app_settings")
      .select("value")
      .eq("key", PROMO_SETTING_KEY)
      .maybeSingle();
    if (error) {
      console.error("[promo] the promotional window is unreadable:", error);
      return { ok: false };
    }
    const row = data as { value: unknown } | null;
    if (!row) return { ok: true, setting: defaultPromoModal() };
    const setting = parsePromoModal(row.value);
    if (setting === null) {
      console.error("[promo] the promotional window is not a window");
    }
    return { ok: true, setting: setting ?? defaultPromoModal() };
  } catch (error) {
    console.error("[promo] the promotional window is unreadable:", error);
    return { ok: false };
  }
}

export type PromoAdminReply =
  | {
      ok: true;
      setting: PromoModal;
      /**
       * The version the page was shown, an instant in UTC with milliseconds
       * (what `toISOString` writes, which is how this code always writes it);
       * null when there is no row yet.
       */
      updatedAt: string | null;
      /** A row exists but is not a window the schema accepts: `setting` is the default. */
      unreadable: boolean;
    }
  | { ok: false; error: AdminFailure };

/** An instant as UTC text with milliseconds; null when it is not an instant. */
function version(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : new Date(at).toISOString();
}

/**
 * What the page edits, read through a handle (the database client and `rows`):
 * the body of `readPromoModalForAdmin`, apart from its door so the assistants'
 * tool (`get_welcome_window`) can read it the same way through its own, whose
 * role it has already checked. Same rule: a failed read is a failure and never
 * an empty setting, and a row that is not a window is `unreadable`, not the
 * default pretending to be it. It throws when a step fails, as a step of a call
 * does; the caller answers.
 */
export async function readPromoModalOver(
  call: Pick<ReadHandle, "db" | "rows">,
): Promise<PromoAdminReply> {
  const row = (await call.rows(
    "read the promotional window",
    call.db
      .from("app_settings")
      .select("value, updated_at")
      .eq("key", PROMO_SETTING_KEY)
      .maybeSingle(),
  )) as { value: unknown; updated_at: unknown } | null;
  if (!row) {
    return {
      ok: true,
      setting: defaultPromoModal(),
      updatedAt: null,
      unreadable: false,
    };
  }
  const setting = parsePromoModal(row.value);
  const updatedAt = version(row.updated_at);
  // A row whose version cannot be read cannot be guarded: the save
  // would be refused as stale for ever. Saying so is the honest answer.
  if (updatedAt === null) return { ok: false, error: "failed" };
  return {
    ok: true,
    setting: setting ?? defaultPromoModal(),
    updatedAt,
    unreadable: setting === null,
  };
}

export async function readPromoModalForAdmin(
  accessToken: string | null,
  { deadlineMs = COUPON_CALL_DEADLINE_MS }: { deadlineMs?: number } = {},
): Promise<PromoAdminReply> {
  const run = await asAdmin(
    accessToken,
    deadlineMs,
    "read the promotional window",
    (call): Promise<PromoAdminReply> => readPromoModalOver(call),
  );
  if (run.done) return run.value;
  return {
    ok: false,
    error: run.error === "too_large" ? "failed" : run.error,
  };
}
