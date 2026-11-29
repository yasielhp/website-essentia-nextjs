import { getAdminClient } from "@/lib/insforge-admin";
import { readAllPages } from "@/lib/campaigns/paged-read";
import {
  asAdmin,
  COUPON_CALL_DEADLINE_MS,
  type AdminFailure,
} from "@/lib/coupons/admin-call";
import type { ReadHandle } from "@/lib/coupons/read";
import { defaultPromoModal, type PromoModal } from "./schema";
import {
  parsePromoWindowId,
  PROMO_WINDOW_FIELDS,
  windowFromRow,
  type PromoWindowRow,
  type PromoWindowSummary,
} from "./windows";

/**
 * Reading the welcome windows: the rows of `promo_windows`, one per window
 * (`insforge/migrations/20261129_promo_windows.sql`). SERVER ONLY (the service
 * key). There are two kinds of reader, because they answer different
 * questions:
 *
 *  - `readPromoWindowsStrict()`: WHAT THE SITE MAY SHOW, the windows that are
 *    ON, for the public route's snapshot, which it caches. Public in effect (the
 *    route serves it to anybody), so it needs no session. It never throws, and
 *    it tells "no window" from "unreadable" (see its own comment), because what
 *    it reads is kept for a minute (`PROMO_REVALIDATE_SECONDS`): a failed read
 *    is `ok: false`, never "no window", and a row the schema refuses is skipped
 *    (logged), so one bad row costs only itself.
 *
 *  - `listPromoWindowsForAdmin(token)` and `getPromoWindowForAdmin(token, id)`:
 *    WHAT THE DASHBOARD LISTS AND EDITS, every window and one, administrators
 *    only, through the same door as every coupon call (`asAdmin`: the role
 *    check, one clock of eight seconds, failures said without their why). Here
 *    a failed read must NOT look like an empty list or an empty window: the
 *    card would say the website shows nothing, and an administrator who saved
 *    a page opened on a blank would replace the real window with it. So each
 *    answers `ok: false` on any failure, and a row that is saved but cannot be
 *    read is said (`window: null` in the list, `unreadable` on its page).
 *
 * The bodies of the two dashboard reads (`listPromoWindowsOver`,
 * `getPromoWindowOver`) are apart from their door: the assistants' tools
 * (`list_welcome_windows`, `get_welcome_window`) call them too, through the
 * MCP role table (`defineTool`), with a plain handle
 * (`app/lib/mcp/read-handle.ts`).
 *
 * Nothing here reads `app_settings`: the single window of before (its key
 * `promo_modal`) is copied into the table by the migration and left there,
 * unread, for the code before this branch should it be rolled back.
 *
 * Nothing here writes.
 */

type PromoDb = ReturnType<typeof getAdminClient>["database"];

/** An instant as UTC text with milliseconds; null when it is not an instant. */
function version(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : new Date(at).toISOString();
}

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
