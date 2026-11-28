import {
  asAdmin,
  COUPON_CALL_DEADLINE_MS,
  type AdminCall,
  type AdminFailure,
} from "@/lib/coupons/admin-call";
import { expectedUpdatedAtSchema } from "@/lib/coupons/input";
import { isLiveBookingStatus } from "@/lib/coupons/live-use";
import { PROMO_SETTING_KEY } from "./constants";
import { couponWarningOf, type PromoCouponWarning } from "./coupon-warning";
import { fieldOf, promoModalSchema, type PromoField } from "./schema";

/**
 * Saving the promotional window (`app_settings`, key `promo_modal`). It is what
 * `savePromoModal` runs. SERVER ONLY, and deliberately not a `"use server"`
 * module: the action is a thin door onto this, and the reason it is apart is
 * `deadlineMs` and `now`, which a test must be able to set while every
 * argument of an action comes from the browser.
 *
 * THE ONLY WRITER OF THE KEY. The text the site shows every visitor, and the
 * coupon it announces, are set here, so the write is here, with the service key
 * (through `call.db`: `admin-call.ts` makes the client, after the role check
 * and inside the deadline), after the checks that matter:
 *
 *  - WHO: an administrator, asked of the server (`asAdmin`), before anything is
 *    validated. Anybody else is the same `forbidden`.
 *  - WHAT: the fields of the page and no other key (`promoModalSchema` is
 *    strict, plain text only: see `schema.ts`). `updated_by` is the
 *    administrator of the verified session, never an id the browser sends.
 *  - WHICH: the coupon it names has to EXIST (`unknown_coupon`). One that is
 *    switched off, not started, expired or used up is ALLOWED (an
 *    administrator prepares the window before the day), and the answer says
 *    which in `couponWarning`, so the page warns instead of refusing.
 *  - THE SAVE IS OF THE SETTING SHE WAS SHOWN: the input may carry
 *    `expectedUpdatedAt`, and then it only lands on a setting that is still
 *    that version, else it is `stale`:
 *      a string  the row must still have that `updated_at`: ONE conditional
 *                `UPDATE`, so there is no gap between a check and the write;
 *      null      the page saw NO row, so the write is an `INSERT` and the
 *                primary key refuses it if somebody saved first (two
 *                administrators saving a first version no longer overwrite each
 *                other);
 *      absent    no guard, an upsert on `key` (what `writePaymentSettings`
 *                does; for a script or a test that holds no version).
 *    `updated_at` is always written here with millisecond precision, so
 *    equality with what the read answered is exact.
 *
 * AFTER A WRITE, THE SITE IS TOLD: the outcome says `written` (the row was
 * written, or a write was begun and nobody knows how it ended), which the door
 * drops the cache tag on (`updateTag`). A clean refusal never does.
 *
 * Never throws and never returns the database's text: every failure is a key
 * the screen translates.
 */

export type PromoSaveError =
  | AdminFailure
  /** The input is not what the page sends; see `field` for which part. */
  | "invalid"
  /** No coupon has that code. */
  | "unknown_coupon"
  /**
   * The window changed since the page opened (`expectedUpdatedAt` no longer
   * matches): nothing was written; the screen offers to reload it.
   */
  | "stale";

export type PromoSaveReply =
  | {
      ok: true;
      /** The version this save wrote: what the next save of the page sends as `expectedUpdatedAt`. */
      updatedAt: string;
      /** Why the coupon it names would not work now; null when it would. */
      couponWarning: PromoCouponWarning | null;
    }
  | { ok: false; error: PromoSaveError; field?: PromoField };

/** What the door does with the answer: whether a write may have landed. */
export type PromoWriteOutcome = { reply: PromoSaveReply; written: boolean };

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

/** Postgres' code for a unique index: here, the primary key of `app_settings`. */
const UNIQUE_VIOLATION = "23505";
/** The primary key's name, as Postgres gives it to the table's `key` column. */
const PRIMARY_KEY = "app_settings_pkey";

/**
 * Whether the key already has a row: Postgres' code for a unique violation, or
 * the constraint's name (or the phrase Postgres words it with) wherever
 * PostgREST or a wrapper put it. Nobody has seen the SDK's own text for this
 * one, so, as `isSlotTaken` does for the hour of a booking, either is enough.
 */
const isUniqueViolation = (error: unknown): boolean => {
  if (!error || typeof error !== "object") return false;
  const { code, message, details, hint } = error as Record<string, unknown>;
  return (
    code === UNIQUE_VIOLATION ||
    [message, details, hint].some(
      (text) =>
        typeof text === "string" &&
        (text.includes(PRIMARY_KEY) || /duplicate key value/i.test(text)),
    )
  );
};

/**
 * Whether the database ITSELF answered the write with an error: a Postgres
 * error carries its SQLSTATE as a string `code`. An error with none (a
 * gateway's 502 with a text body, a connection that broke) says nothing about
 * whether the row was committed behind it, so the write still counts as
 * possibly landed (`call.wrote` stays true).
 */
const databaseAnswered = (error: unknown): boolean =>
  typeof (error as { code?: unknown } | null)?.code === "string" ||
  isUniqueViolation(error);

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

export async function savePromoModalCore(
  accessToken: string | null,
  raw: unknown,
  {
    deadlineMs = COUPON_CALL_DEADLINE_MS,
    now = () => new Date(),
    requireVersion = false,
  }: {
    deadlineMs?: number;
    now?: () => Date;
    /**
     * The door sets it: a browser's save must say which version it was shown
     * (`expectedUpdatedAt`, a string, or null for "I saw no row"). Left off,
     * an absent version means no guard, an upsert: a path for tests and
     * scripts that is NOT one a Server Action may offer, since the key is the
     * browser's to leave out.
     */
    requireVersion?: boolean;
  } = {},
): Promise<PromoWriteOutcome> {
  const run = await asAdmin(
    accessToken,
    deadlineMs,
    "save the promotional window",
    async (call): Promise<PromoSaveReply> => {
      const refused = (
        error: PromoSaveError,
        field?: PromoField,
      ): PromoSaveReply =>
        field ? { ok: false, error, field } : { ok: false, error };

      // What the page was shown is read apart from the page's own fields: it
      // is not one of them. `undefined` (key absent) is no guard; `null` is
      // "I saw no row".
      let formRaw = raw;
      let expected: string | null | undefined;
      if (isObject(raw) && "expectedUpdatedAt" in raw) {
        const { expectedUpdatedAt, ...rest } = raw;
        const parsed = expectedUpdatedAtSchema.safeParse(expectedUpdatedAt);
        if (!parsed.success) return refused("invalid");
        expected = parsed.data;
        formRaw = rest;
      }

      // The door asked for a version and none came (the key absent, or
      // `undefined`, which a Server Action drops on the way): the save would
      // be unguarded, so it is refused.
      if (requireVersion && expected === undefined) return refused("invalid");

      const form = promoModalSchema.safeParse(formRaw);
      if (!form.success) return refused("invalid", fieldOf(form.error));
      const input = form.data;
      const { db } = call;

      // The coupon it names has to exist; whether it works is only a warning.
      let couponWarning: PromoCouponWarning | null = null;
      if (input.couponCode !== null) {
        const coupon = (await call.rows(
          "read the coupon",
          db
            .from("coupons")
            .select("id, active, starts_at, ends_at, max_redemptions")
            .eq("code", input.couponCode)
            .maybeSingle(),
        )) as CouponRow | null;
        if (!coupon) return refused("unknown_coupon", "couponCode");
        couponWarning = couponWarningOf(
          {
            active: coupon.active === true,
            startsAt: coupon.starts_at,
            endsAt: coupon.ends_at,
            usesLeft: await usesLeftOf(call, coupon),
          },
          now(),
        );
      }

      const updatedAt = now().toISOString();
      const row = {
        key: PROMO_SETTING_KEY,
        value: input,
        updated_at: updatedAt,
        updated_by: call.admin.userId,
      };

      // From here on the write is on its way: if nobody answers, it may land.
      call.wrote = true;

      if (typeof expected === "string") {
        const { key, ...patch } = row;
        const edit = await call.run(
          "save the promotional window",
          db
            .from("app_settings")
            .update(patch)
            .eq("key", key)
            .eq("updated_at", expected)
            .select("key"),
        );
        if (edit.error) {
          if (databaseAnswered(edit.error)) call.wrote = false;
          console.error("[promo] could not save the window:", edit.error);
          return refused("failed");
        }
        // No row written: the setting is gone, or it is no longer the
        // version the page was opened on. Either way the page is out of date.
        if (rowsOf(edit.data).length === 0) {
          call.wrote = false;
          return refused("stale");
        }
      } else if (expected === null) {
        const first = await call.run(
          "save the promotional window",
          db.from("app_settings").insert(row),
        );
        if (first.error) {
          if (databaseAnswered(first.error)) call.wrote = false;
          if (isUniqueViolation(first.error)) return refused("stale");
          console.error("[promo] could not save the window:", first.error);
          return refused("failed");
        }
      } else {
        const saved = await call.run(
          "save the promotional window",
          db.from("app_settings").upsert(row, { onConflict: "key" }),
        );
        if (saved.error) {
          if (databaseAnswered(saved.error)) call.wrote = false;
          console.error("[promo] could not save the window:", saved.error);
          return refused("failed");
        }
      }
      return { ok: true, updatedAt, couponWarning };
    },
  );

  if (!run.done) {
    return {
      reply: {
        ok: false,
        // A call that saves reads no table that can outgrow a read (the uses
        // of one coupon are paged, and a coupon's are far from the cap): if
        // one ever did, it is a failure.
        error: run.error === "too_large" ? "failed" : run.error,
      },
      written: run.wrote,
    };
  }
  return { reply: run.value, written: run.wrote };
}
