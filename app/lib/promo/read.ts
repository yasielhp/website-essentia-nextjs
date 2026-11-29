import { getAdminClient } from "@/lib/insforge-admin";
import { readAllPages } from "@/lib/campaigns/paged-read";
import {
  asAdmin,
  COUPON_CALL_DEADLINE_MS,
  type AdminFailure,
} from "@/lib/coupons/admin-call";
import type { ReadHandle } from "@/lib/coupons/read";
import { PROMO_FIRST_WINDOW_NAME, PROMO_SETTING_KEY } from "./constants";
import { defaultPromoModal, parsePromoModal, type PromoModal } from "./schema";
import {
  parsePromoWindowId,
  PROMO_WINDOW_FIELDS,
  windowFromRow,
  type PromoWindowRow,
  type PromoWindowSummary,
} from "./windows";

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
 * THE WINDOWS OF `promo_windows` (one row per window,
 * `insforge/migrations/20261129_promo_windows.sql`) have the same two kinds of
 * reader, by the same rules:
 *
 *  - `readPromoWindowsStrict()`: the windows that are ON, for the public
 *    route's snapshot; no session, never throws, a failed read `ok: false`
 *    (never "no window", which would be kept for a minute), and a row the
 *    schema refuses is skipped (logged), so one bad row costs only itself.
 *  - `listPromoWindowsForAdmin(token)` and `getPromoWindowForAdmin(token, id)`:
 *    every window, and one, for the dashboard, behind `asAdmin`; their bodies
 *    (`listPromoWindowsOver`, `getPromoWindowOver`) take a handle, for the
 *    assistants' tools as above.
 *
 * Until every reader has moved to the table, the readers of the old key stay,
 * and read its value (saved before windows had names) under the name its copy
 * in the table has (`settingOfValue`).
 *
 * Nothing here writes.
 */

/**
 * What the PAGE of the old key opens on when there is no window to read (no
 * row, or a value that is not one): the default, under the name the key's
 * window has everywhere, so the page's form (which names every window) can
 * save it. The public reader keeps the plain default: it only says "off".
 */
const firstWindowDefault = (): PromoModal => ({
  ...defaultPromoModal(),
  name: PROMO_FIRST_WINDOW_NAME,
});

/**
 * The window a value of the old key holds. The value was saved before windows
 * had a name, so it is read with the name the migration gives its copy
 * (`PROMO_FIRST_WINDOW_NAME`), whatever it says of one; anything that is not
 * an object is passed on as it is, for the schema to refuse.
 */
function settingOfValue(value: unknown): PromoModal | null {
  return parsePromoModal(
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? { ...value, name: PROMO_FIRST_WINDOW_NAME }
      : value,
  );
}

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
    const setting = settingOfValue(row.value);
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
      setting: firstWindowDefault(),
      updatedAt: null,
      unreadable: false,
    };
  }
  const setting = settingOfValue(row.value);
  const updatedAt = version(row.updated_at);
  // A row whose version cannot be read cannot be guarded: the save
  // would be refused as stale for ever. Saying so is the honest answer.
  if (updatedAt === null) return { ok: false, error: "failed" };
  return {
    ok: true,
    setting: setting ?? firstWindowDefault(),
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

// ── The windows of `promo_windows` ──────────────────────────────────────

/** What the public route asks of the table (`readPromoWindowsStrict`). */
export type PromoWindowsStrictReply =
  { ok: true; windows: { id: string; setting: PromoModal }[] } | { ok: false };

type StrictRow = Pick<PromoWindowRow, "id"> & Partial<PromoWindowRow>;

/**
 * The windows that are ON, for the public route's snapshot: each one's id and
 * the window it holds, by `starts_at` (open starts first) and then `id`, so
 * the order never depends on how the database feels that day. The rule that
 * two windows that are on never share a moment is the table's, so at most one
 * of these is open at any instant; which one is open NOW is the route's
 * question, asked at the time it answers, not here.
 *
 *  - A row the schema refuses (a hand-edited row, an older shape) is SKIPPED
 *    and logged: it shows nothing, and the others still show. That is a stable
 *    state the route may keep.
 *  - A database error, a client that throws or a table past the read's cap is
 *    `ok: false`, which the route must NOT keep: it says "could not be read",
 *    never "no window".
 *
 * Read a page at a time to its end (`readAllPages`): the database answers at
 * most a thousand rows to one request, and a window cut off the list would be
 * a window that silently does not show. `db` is a parameter so a test can hand
 * over a fake. Nothing here writes.
 */
export async function readPromoWindowsStrict(
  db?: PromoDb,
): Promise<PromoWindowsStrictReply> {
  try {
    const client = db ?? getAdminClient().database;
    const rows = await readAllPages<StrictRow>(
      "the welcome windows",
      (from, to) =>
        client
          .from("promo_windows")
          .select(`id, ${PROMO_WINDOW_FIELDS}`)
          .eq("enabled", true)
          .order("starts_at", { ascending: true, nullsFirst: true })
          .order("id", { ascending: true })
          .range(from, to),
    );
    const windows: { id: string; setting: PromoModal }[] = [];
    for (const row of rows) {
      const setting = windowFromRow(row);
      // `enabled` is asked of the query; a row that came back off anyway (a
      // fake, a filter dropped on the way) is not shown.
      if (setting === null || typeof row.id !== "string") {
        console.error("[promo] a welcome window is not a window:", row.id);
        continue;
      }
      if (!setting.enabled) continue;
      windows.push({ id: row.id, setting });
    }
    return { ok: true, windows };
  } catch (error) {
    console.error("[promo] the welcome windows are unreadable:", error);
    return { ok: false };
  }
}

/** Every window, for the dashboard's list. */
export type PromoWindowListReply =
  | { ok: true; windows: PromoWindowSummary[] }
  | { ok: false; error: AdminFailure };

/** One window, for its page: what it edits and the version a save must name. */
export type PromoWindowReply =
  | {
      ok: true;
      id: string;
      /** The window; the default (with the row's name) when `unreadable`. */
      setting: PromoModal;
      /** The version, an instant in UTC with milliseconds. */
      updatedAt: string;
      /** The row exists but is not a window the schema accepts. */
      unreadable: boolean;
    }
  | { ok: false; error: AdminFailure | "not_found" };

/** The columns the dashboard reads of a window. */
const ADMIN_COLUMNS = `id, ${PROMO_WINDOW_FIELDS}, created_at, updated_at`;

/** The row's name as text, trimmed; "" when the column is not text. */
const nameOf = (row: { name?: unknown }): string =>
  typeof row.name === "string" ? row.name.trim() : "";

/**
 * Every window, newest first (`created_at`, then `id` for a total order, a
 * page at a time), through a handle: the body of `listPromoWindowsForAdmin`,
 * apart from its door so the assistants' tools read it the same way through
 * their own. A row the schema refuses is LISTED, with its `name` column and
 * `window: null`, so the dashboard can say so instead of hiding it; one whose
 * version cannot be read is listed that way too (it could never be saved).
 * It throws when a step fails, as a step of a call does; the caller answers.
 */
export async function listPromoWindowsOver(
  call: Pick<ReadHandle, "db" | "paged">,
): Promise<PromoWindowListReply> {
  const { db } = call;
  const rows = await call.paged<Partial<PromoWindowRow>>(
    "read the welcome windows",
    "the welcome windows",
    (from, to) =>
      db
        .from("promo_windows")
        .select(ADMIN_COLUMNS)
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(from, to),
  );
  const windows: PromoWindowSummary[] = [];
  for (const row of rows) {
    if (typeof row.id !== "string") continue;
    const updatedAt = version(row.updated_at);
    const window = updatedAt === null ? null : windowFromRow(row);
    windows.push({
      id: row.id,
      name: window?.name ?? nameOf(row),
      updatedAt: updatedAt ?? "",
      window,
    });
  }
  return { ok: true, windows };
}

export async function listPromoWindowsForAdmin(
  accessToken: string | null,
  { deadlineMs = COUPON_CALL_DEADLINE_MS }: { deadlineMs?: number } = {},
): Promise<PromoWindowListReply> {
  const run = await asAdmin(
    accessToken,
    deadlineMs,
    "read the welcome windows",
    (call): Promise<PromoWindowListReply> => listPromoWindowsOver(call),
  );
  if (run.done) return run.value;
  return {
    ok: false,
    // Far past any number of windows a centre keeps: if it ever happened, it
    // is a failure of the read, said as one.
    error: run.error === "too_large" ? "failed" : run.error,
  };
}

/**
 * One window by its id, through a handle: the body of `getPromoWindowForAdmin`.
 * An id that is not a uuid names no row and is `not_found` with no query. A
 * failed read is a failure, never an empty window an administrator might save
 * over the real one; a row the schema refuses opens as the default, with the
 * row's name, and says `unreadable`; a row whose version cannot be read is a
 * failure (a save could never name it). It throws when a step fails.
 */
export async function getPromoWindowOver(
  call: Pick<ReadHandle, "db" | "rows">,
  id: unknown,
): Promise<PromoWindowReply> {
  const wanted = parsePromoWindowId(id);
  if (wanted === null) return { ok: false, error: "not_found" };
  const row = (await call.rows(
    "read the welcome window",
    call.db
      .from("promo_windows")
      .select(ADMIN_COLUMNS)
      .eq("id", wanted)
      .maybeSingle(),
  )) as Partial<PromoWindowRow> | null;
  if (!row) return { ok: false, error: "not_found" };
  const updatedAt = version(row.updated_at);
  if (updatedAt === null) return { ok: false, error: "failed" };
  const setting = windowFromRow(row);
  return {
    ok: true,
    id: wanted,
    setting: setting ?? { ...defaultPromoModal(), name: nameOf(row) },
    updatedAt,
    unreadable: setting === null,
  };
}

export async function getPromoWindowForAdmin(
  accessToken: string | null,
  id: unknown,
  { deadlineMs = COUPON_CALL_DEADLINE_MS }: { deadlineMs?: number } = {},
): Promise<PromoWindowReply> {
  const run = await asAdmin(
    accessToken,
    deadlineMs,
    "read the welcome window",
    (call): Promise<PromoWindowReply> => getPromoWindowOver(call, id),
  );
  if (run.done) return run.value;
  return {
    ok: false,
    error: run.error === "too_large" ? "failed" : run.error,
  };
}
