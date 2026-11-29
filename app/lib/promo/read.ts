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
 * two readers, because they answer different questions:
 *
 *  - `readPromoModalStrict()`: WHAT THE SITE SHOWS, through the public route,
 *    which caches it. Public in effect (the route serves it to anybody), so it
 *    needs no session; a missing row or a value that is not a window is the
 *    default, which is a window that is SWITCHED OFF (a bad edit can only cost
 *    the visitors a window, never break a page, never show one not meant to
 *    be), but it must tell "off" from "unreadable" (see its own comment),
 *    because what it reads is kept for a minute (`PROMO_REVALIDATE_SECONDS`).
 *    It never throws. (A lenient reader that answered the default for a
 *    failed read too, `readPromoModal`, was used by nothing but its tests and
 *    was removed on 2026-11-29; its tests now hold this one.)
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
 * `readPromoModalOver(call)` is the body of the second, apart from its door: the
 * assistants' tool `get_welcome_window` calls it too, through the MCP role table
 * (`defineTool`), with a plain handle (`app/lib/mcp/read-handle.ts`).
 *
 * Nothing here writes.
 */

/** What the public route asks of the setting (`readPromoModalStrict`). */
export type PromoStrictReply =
  { ok: true; setting: PromoModal } | { ok: false };

type PromoDb = ReturnType<typeof getAdminClient>["database"];

/**
 * The reader of the PUBLIC route, the one that tells "it is off" from "it could
 * not be read".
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
