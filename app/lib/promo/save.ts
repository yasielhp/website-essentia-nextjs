import {
  asAdmin,
  COUPON_CALL_DEADLINE_MS,
  type AdminCall,
  type AdminFailure,
} from "@/lib/coupons/admin-call";
import { z } from "zod";
import { couponIdSchema, expectedUpdatedAtSchema } from "@/lib/coupons/input";
import { isLiveBookingStatus } from "@/lib/coupons/live-use";
import { couponWarningOf, type PromoCouponWarning } from "./coupon-warning";
import {
  fieldOf,
  isCaptureWithoutCoupon,
  promoModalSchema,
  type PromoField,
  type PromoModal,
} from "./schema";
import {
  overlappingWindow,
  parsePromoWindowId,
  windowToRow,
  type PromoWindowRow,
  type PromoWindowSpan,
} from "./windows";

/**
 * Saving the welcome windows: the rows of `promo_windows`, one per window
 * (`insforge/migrations/20261129_promo_windows.sql`): create, edit, switch and
 * delete (`createPromoWindowCore` and the three after it). SERVER ONLY, and
 * deliberately not a `"use server"` module: the actions are thin doors onto
 * this, and the reason it is apart is `deadlineMs` and `now`, which a test must
 * be able to set while every argument of an action comes from the browser.
 *
 * THE ONLY WRITER OF THE TABLE. The text the site shows every visitor, and the
 * coupon it announces, are set here, so the writes are here, with the service
 * key (through `call.db`: `admin-call.ts` makes the client, after the role
 * check and inside the deadline), after the checks that matter:
 *
 *  - WHO: an administrator, asked of the server (`asAdmin`), before anything is
 *    validated. Anybody else is the same `forbidden`. `created_by` and
 *    `updated_by` are the administrator of the verified session, never an id
 *    the browser sends.
 *  - WHAT: the fields of the page and no other key (`promoModalSchema` is
 *    strict, plain text only, a name: see `schema.ts`); an edit adds the
 *    window's `id` and the version it was shown, a switch and a delete take
 *    `{ id, enabled }` and `{ id }`.
 *  - WHICH COUPON: the coupon a window names has to EXIST (`unknown_coupon`).
 *    One that is switched off, not started, expired or used up is ALLOWED (an
 *    administrator prepares the window before the day), and the answer says
 *    which in `couponWarning`, so the page warns instead of refusing.
 *  - NEVER TWO AT ONCE: two windows that are ON cannot share a moment. Before
 *    a window is written ON (created or edited switched on, or switched on),
 *    the windows that are on are read and the first that shares a moment with
 *    it (by start, open starts first: `rangesOverlap`, both ends inclusive)
 *    refuses the save as `overlaps`, NAMING it (`overlapsWith`), on the field
 *    `startsAt`. The table's exclusion constraint is the barrier for the race
 *    between two saves (both read before either writes): its refusal,
 *    `23P01`, is `overlaps` too, without a name, since the database's text is
 *    never passed on.
 *  - THE EDIT IS OF THE VERSION SHOWN: one conditional update on `id` and
 *    `updated_at`; no row is `stale`, or `not_found` when the window is gone.
 *    Every write stamps `updated_at` with milliseconds, so the version the
 *    read answered compares exactly, and a switch or an edit by somebody else
 *    makes an open page stale.
 *
 * AFTER A WRITE, THE SITE IS TOLD: the outcome says `written` (the row was
 * written, or a write was begun and nobody knows how it ended), which the
 * doors drop the cache tag on (`updateTag`). A clean refusal never does.
 *
 * Nothing here writes `app_settings`: the single window of before (its key
 * `promo_modal`) is copied into the table by the migration and left there,
 * unread, for the code before this branch should it be rolled back.
 *
 * Never throws and never returns the database's text: every failure is a key
 * the screen translates.
 */

type CouponRow = {
  id: string;
  active: boolean | null;
  starts_at: string | null;
  ends_at: string | null;
  max_redemptions: number | null;
};

/** The booking embedded in a redemption: one object, an array, or nothing. */
type Embedded = { status: string | null } | { status: string | null }[] | null;

const statusOf = (embedded: Embedded | undefined): string | null =>
  (Array.isArray(embedded) ? embedded[0] : embedded)?.status ?? null;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Whether the database ITSELF answered the write with an error: a Postgres
 * error carries its SQLSTATE as a string `code`. An error with none (a
 * gateway's 502 with a text body, a connection that broke) says nothing about
 * whether the row was committed behind it, so the write still counts as
 * possibly landed (`call.wrote` stays true).
 */
const databaseAnswered = (error: unknown): boolean =>
  typeof (error as { code?: unknown } | null)?.code === "string";

/** The rows an `UPDATE ... RETURNING` answered, whether the client gave a list or the one row. */
const rowsOf = (data: unknown): unknown[] =>
  Array.isArray(data) ? data : data ? [data] : [];

/**
 * What is left of the coupon's limit: its live uses are the redemptions whose
 * booking is not cancelled (the one predicate of `live-use.ts`, which the
 * dashboard's own count and the judge agree on), read a page at a time. Null
 * when the coupon has no limit, and then nothing is read.
 */
async function usesLeftOf(
  call: AdminCall,
  coupon: CouponRow,
): Promise<number | null> {
  const max = coupon.max_redemptions;
  if (max === null) return null;
  const { db } = call;
  const uses = await call.paged<{ bookings: Embedded }>(
    "read the uses of the coupon",
    "the uses of the coupon",
    (from, to) =>
      db
        .from("coupon_redemptions")
        .select("id, bookings(status)")
        .eq("coupon_id", coupon.id)
        .order("id", { ascending: true })
        .range(from, to),
  );
  const live = uses.filter((use) =>
    isLiveBookingStatus(statusOf(use.bookings)),
  ).length;
  return Math.max(0, max - live);
}

/** The answer of `couponOf` when no coupon has the code. */
const UNKNOWN_COUPON = Symbol("unknown coupon");

/**
 * The coupon a window names, judged for the save's answer: it has to EXIST
 * (`UNKNOWN_COUPON` when it does not), and whether it WORKS is only a warning
 * (`couponWarningOf`: switched off, not started, expired, used up), because an
 * administrator prepares a window before its coupon's day. Null for no
 * coupon, or one that works. A read that fails ends the call, as every step.
 */
async function couponOf(
  call: AdminCall,
  code: string | null,
  now: () => Date,
): Promise<PromoCouponWarning | null | typeof UNKNOWN_COUPON> {
  if (code === null) return null;
  const coupon = (await call.rows(
    "read the coupon",
    call.db
      .from("coupons")
      .select("id, active, starts_at, ends_at, max_redemptions")
      .eq("code", code)
      .maybeSingle(),
  )) as CouponRow | null;
  if (!coupon) return UNKNOWN_COUPON;
  return couponWarningOf(
    {
      active: coupon.active === true,
      startsAt: coupon.starts_at,
      endsAt: coupon.ends_at,
      usesLeft: await usesLeftOf(call, coupon),
    },
    now(),
  );
}

/** What a save of a window can refuse with. */
export type PromoSaveError =
  | AdminFailure
  /** The input is not what the page sends; see `field` for which part. */
  | "invalid"
  /** No coupon has that code. */
  | "unknown_coupon"
  /** The window changed since the page opened: nothing was written. */
  | "stale"
  /** No window has that id (any more). */
  | "not_found"
  /** It would be on at a moment another window that is on covers. */
  | "overlaps";

export type PromoWindowRefusal = {
  ok: false;
  error: PromoSaveError;
  field?: PromoField;
  /** The window it clashes with, when the save found it (not when the database refused). */
  overlapsWith?: { id: string; name: string };
};

export type PromoWindowSaveReply =
  | {
      ok: true;
      id: string;
      /** The version this write left: what the next save of the page names. */
      updatedAt: string;
      /** Why the coupon it names would not work now; null when it would. */
      couponWarning: PromoCouponWarning | null;
    }
  | PromoWindowRefusal;

export type PromoWindowDeleteReply = { ok: true } | PromoWindowRefusal;

/** What the door does with the answer: whether a write may have landed. */
export type PromoWindowWriteOutcome<R = PromoWindowSaveReply> = {
  reply: R;
  written: boolean;
};

type WindowOptions = { deadlineMs?: number; now?: () => Date };

/** Postgres' code for an exclusion constraint's refusal. */
const EXCLUSION_VIOLATION = "23P01";
/** The constraint's name, as the migration gives it. */
const NO_OVERLAP = "promo_windows_no_overlap";

/**
 * Whether the database refused the write because it would overlap a window
 * that is on: the SQLSTATE, or the constraint's name (or the phrase Postgres
 * words it with) wherever PostgREST or a wrapper put it, as `isSlotTaken` reads
 * a booking's.
 */
const isOverlapViolation = (error: unknown): boolean => {
  if (!error || typeof error !== "object") return false;
  const { code, message, details, hint } = error as Record<string, unknown>;
  return (
    code === EXCLUSION_VIOLATION ||
    [message, details, hint].some(
      (text) =>
        typeof text === "string" &&
        (text.includes(NO_OVERLAP) ||
          /conflicting key value violates exclusion constraint/i.test(text)),
    )
  );
};

/** What the save reads of the windows that are on. */
type OnRow = Pick<PromoWindowRow, "id" | "name" | "starts_at" | "ends_at">;

/**
 * The first window that is ON, other than `selfId`, that shares a moment with
 * `span`, by start (open starts first) then id; null when none. Read a page at
 * a time to its end. A read that fails ends the call, as every step: a save
 * that cannot tell whether it clashes is not let through on a guess (the
 * database would refuse it anyway, but without naming the other window).
 */
async function overlapOf(
  call: AdminCall,
  span: PromoWindowSpan,
  selfId: string | null,
): Promise<{ id: string; name: string } | null> {
  const { db } = call;
  const on = await call.paged<OnRow>(
    "read the windows that are on",
    "the windows that are on",
    (from, to) =>
      db
        .from("promo_windows")
        .select("id, name, starts_at, ends_at")
        .eq("enabled", true)
        .order("starts_at", { ascending: true, nullsFirst: true })
        .order("id", { ascending: true })
        .range(from, to),
  );
  const clash = overlappingWindow(
    span,
    on
      .filter((row) => row.id !== selfId)
      .map((row) => ({
        id: row.id,
        name: typeof row.name === "string" ? row.name.trim() : "",
        startsAt: row.starts_at,
        endsAt: row.ends_at,
      })),
  );
  return clash ? { id: clash.id, name: clash.name } : null;
}

const refusal = (
  error: PromoSaveError,
  field?: PromoField,
  overlapsWith?: { id: string; name: string },
): PromoWindowRefusal => ({
  ok: false,
  error,
  ...(field ? { field } : {}),
  ...(overlapsWith ? { overlapsWith } : {}),
});

/** What the end of a door makes of a call that did not finish. */
function unfinished(run: {
  error: AdminFailure | "too_large";
  wrote: boolean;
}): PromoWindowWriteOutcome<PromoWindowRefusal> {
  return {
    // Nothing a save reads can outgrow a read (the windows a centre keeps,
    // one coupon's uses): if one ever did, it is a failure.
    reply: refusal(run.error === "too_large" ? "failed" : run.error),
    written: run.wrote,
  };
}

/**
 * The checks every save of a whole window makes before it writes, in this
 * order: the form, the coupon, and (only for a window that will be ON) the
 * other windows that are on. The answer is the window to write and its
 * coupon's warning, or the refusal.
 */
async function judgeWindow(
  call: AdminCall,
  formRaw: unknown,
  selfId: string | null,
  now: () => Date,
): Promise<
  | { ok: true; input: PromoModal; couponWarning: PromoCouponWarning | null }
  | PromoWindowRefusal
> {
  const form = promoModalSchema.safeParse(formRaw);
  if (!form.success) return refusal("invalid", fieldOf(form.error));
  const input = form.data;
  const coupon = await couponOf(call, input.couponCode, now);
  if (coupon === UNKNOWN_COUPON) {
    return refusal("unknown_coupon", "couponCode");
  }
  if (input.enabled) {
    const clash = await overlapOf(call, input, selfId);
    if (clash) return refusal("overlaps", "startsAt", clash);
  }
  return { ok: true, input, couponWarning: coupon };
}

/**
 * What a write the database answered with an error becomes: the database said
 * so (a SQLSTATE), so nothing was written; an overlap is `overlaps`, anything
 * else `failed`, logged with the database's own text, which never leaves here.
 */
function writeRefused(
  call: AdminCall,
  error: unknown,
  what: string,
): PromoWindowRefusal {
  if (databaseAnswered(error) || isOverlapViolation(error)) {
    call.wrote = false;
  }
  if (isOverlapViolation(error)) return refusal("overlaps", "startsAt");
  console.error(`[promo] could not ${what}:`, error);
  return refusal("failed");
}

/**
 * Creates a window from the form (`promoModalSchema`, strict: no id, no
 * version, no author). Its id is the database's; `created_*` and `updated_*`
 * are this administrator and this instant.
 */
export async function createPromoWindowCore(
  accessToken: string | null,
  raw: unknown,
  {
    deadlineMs = COUPON_CALL_DEADLINE_MS,
    now = () => new Date(),
  }: WindowOptions = {},
): Promise<PromoWindowWriteOutcome> {
  const run = await asAdmin(
    accessToken,
    deadlineMs,
    "create a welcome window",
    async (call): Promise<PromoWindowSaveReply> => {
      const judged = await judgeWindow(call, raw, null, now);
      if (!judged.ok) return judged;
      const at = now().toISOString();
      const author = call.admin.userId;

      call.wrote = true;
      const saved = await call.run(
        "create the welcome window",
        call.db
          .from("promo_windows")
          .insert({
            ...windowToRow(judged.input),
            created_by: author,
            created_at: at,
            updated_by: author,
            updated_at: at,
          })
          .select("id"),
      );
      if (saved.error) {
        return writeRefused(call, saved.error, "create the welcome window");
      }
      const id = (rowsOf(saved.data)[0] as { id?: unknown } | undefined)?.id;
      // An insert always answers with its row: none is the database's
      // failure, and the row may still be there (`wrote` stays true).
      if (typeof id !== "string") return refusal("failed");
      return {
        ok: true,
        id,
        updatedAt: at,
        couponWarning: judged.couponWarning,
      };
    },
  );
  if (!run.done) return unfinished(run);
  return { reply: run.value, written: run.wrote };
}

/**
 * Edits a window with the whole form: `{ id, expectedUpdatedAt, ...form }`.
 * `expectedUpdatedAt` is REQUIRED (the `updatedAt` the page was opened with,
 * or the one its last save answered): the write is ONE conditional update on
 * the id and that version, so nothing lands on a window somebody else changed
 * since. No row written is `stale`, or `not_found` when the window is gone.
 */
export async function updatePromoWindowCore(
  accessToken: string | null,
  raw: unknown,
  {
    deadlineMs = COUPON_CALL_DEADLINE_MS,
    now = () => new Date(),
  }: WindowOptions = {},
): Promise<PromoWindowWriteOutcome> {
  const run = await asAdmin(
    accessToken,
    deadlineMs,
    "save a welcome window",
    async (call): Promise<PromoWindowSaveReply> => {
      if (!isObject(raw)) return refusal("invalid");
      const { id: rawId, expectedUpdatedAt, ...formRaw } = raw;
      const id = parsePromoWindowId(rawId);
      const expected = expectedUpdatedAtSchema.safeParse(expectedUpdatedAt);
      // A version is required: an edit that names none would be unguarded.
      if (
        id === null ||
        !expected.success ||
        typeof expected.data !== "string"
      ) {
        return refusal("invalid");
      }
      const judged = await judgeWindow(call, formRaw, id, now);
      if (!judged.ok) return judged;
      const at = now().toISOString();
      const { db } = call;

      call.wrote = true;
      const saved = await call.run(
        "save the welcome window",
        db
          .from("promo_windows")
          .update({
            ...windowToRow(judged.input),
            updated_by: call.admin.userId,
            updated_at: at,
          })
          .eq("id", id)
          .eq("updated_at", expected.data)
          .select("id"),
      );
      if (saved.error) {
        return writeRefused(call, saved.error, "save the welcome window");
      }
      if (rowsOf(saved.data).length === 0) {
        // Nothing written: the window is gone, or it is no longer the version
        // the page was opened on. Which one is asked once; a read that fails
        // says stale, which reloads the page either way.
        call.wrote = false;
        const still = await call.run(
          "read the welcome window again",
          db.from("promo_windows").select("id").eq("id", id).maybeSingle(),
        );
        return refusal(!still.error && !still.data ? "not_found" : "stale");
      }
      return {
        ok: true,
        id,
        updatedAt: at,
        couponWarning: judged.couponWarning,
      };
    },
  );
  if (!run.done) return unfinished(run);
  return { reply: run.value, written: run.wrote };
}

const switchSchema = z.strictObject({
  id: couponIdSchema,
  enabled: z.boolean(),
});

/** What the switch reads of the window it switches on. */
type SwitchedRow = Pick<
  PromoWindowRow,
  "id" | "coupon_code" | "starts_at" | "ends_at" | "content"
>;

/**
 * Switches a window on or off (`{ id, enabled }`, strict; the switch a real
 * boolean). It writes `enabled`, `updated_at` and `updated_by` and NOTHING
 * else, so the switch in the list never undoes an edit somebody is making,
 * and it bumps the version, so a page opened before it is stale on its next
 * save. Switching ON is judged as a save that is on: the window must exist
 * (`not_found`); a window that asks for an address must name a coupon, the
 * save's own rule (`isCaptureWithoutCoupon`), refused as the save refuses it,
 * `invalid` on the field `couponCode` (the card says «couponRequired»); its
 * coupon must exist (`unknown_coupon`, said with no field: the list has none),
 * and it must not share a moment with another window that is on (`overlaps`,
 * naming it). Switching OFF is never refused but for a window that is not
 * there, so a window left on that a save would refuse can always be switched
 * off. No version is asked: what it changes is one column, and the list's
 * switch shows the state it read.
 */
export async function setPromoWindowEnabledCore(
  accessToken: string | null,
  raw: unknown,
  {
    deadlineMs = COUPON_CALL_DEADLINE_MS,
    now = () => new Date(),
  }: WindowOptions = {},
): Promise<PromoWindowWriteOutcome> {
  const run = await asAdmin(
    accessToken,
    deadlineMs,
    "switch a welcome window",
    async (call): Promise<PromoWindowSaveReply> => {
      const input = switchSchema.safeParse(raw);
      if (!input.success) return refusal("invalid");
      const { id, enabled } = input.data;
      const { db } = call;

      let couponWarning: PromoCouponWarning | null = null;
      if (enabled) {
        const row = (await call.rows(
          "read the welcome window",
          db
            .from("promo_windows")
            .select("id, coupon_code, starts_at, ends_at, content")
            .eq("id", id)
            .maybeSingle(),
        )) as SwitchedRow | null;
        if (!row) return refusal("not_found");
        // The kind is read from the row as it is stored (the window may not
        // even read: a switch judges only what it is about to turn on).
        if (
          isCaptureWithoutCoupon({
            couponCode: row.coupon_code ?? null,
            content: isObject(row.content) ? row.content : {},
          })
        ) {
          return refusal("invalid", "couponCode");
        }
        const coupon = await couponOf(call, row.coupon_code ?? null, now);
        if (coupon === UNKNOWN_COUPON) return refusal("unknown_coupon");
        couponWarning = coupon;
        const clash = await overlapOf(
          call,
          { startsAt: row.starts_at, endsAt: row.ends_at },
          id,
        );
        if (clash) return refusal("overlaps", "startsAt", clash);
      }

      const at = now().toISOString();
      call.wrote = true;
      const saved = await call.run(
        "switch the welcome window",
        db
          .from("promo_windows")
          .update({ enabled, updated_by: call.admin.userId, updated_at: at })
          .eq("id", id)
          .select("id"),
      );
      if (saved.error) {
        return writeRefused(call, saved.error, "switch the welcome window");
      }
      if (rowsOf(saved.data).length === 0) {
        call.wrote = false;
        return refusal("not_found");
      }
      return { ok: true, id, updatedAt: at, couponWarning };
    },
  );
  if (!run.done) return unfinished(run);
  return { reply: run.value, written: run.wrote };
}

const deleteSchema = z.strictObject({ id: couponIdSchema });

/**
 * Deletes a window (`{ id }`, strict), switched on or not: a window is the
 * team's own text and nothing points at it (a coupon is named by its code, and
 * a coupon's code is locked only while a window names it, so deleting the
 * window frees it). A window that is not there is `not_found`. The page asks
 * before it sends this.
 */
export async function deletePromoWindowCore(
  accessToken: string | null,
  raw: unknown,
  { deadlineMs = COUPON_CALL_DEADLINE_MS }: { deadlineMs?: number } = {},
): Promise<PromoWindowWriteOutcome<PromoWindowDeleteReply>> {
  const run = await asAdmin(
    accessToken,
    deadlineMs,
    "delete a welcome window",
    async (call): Promise<PromoWindowDeleteReply> => {
      const input = deleteSchema.safeParse(raw);
      if (!input.success) return refusal("invalid");
      call.wrote = true;
      const gone = await call.run(
        "delete the welcome window",
        call.db
          .from("promo_windows")
          .delete()
          .eq("id", input.data.id)
          .select("id"),
      );
      if (gone.error) {
        return writeRefused(call, gone.error, "delete the welcome window");
      }
      if (rowsOf(gone.data).length === 0) {
        call.wrote = false;
        return refusal("not_found");
      }
      return { ok: true };
    },
  );
  if (!run.done) return unfinished(run);
  return { reply: run.value, written: run.wrote };
}
