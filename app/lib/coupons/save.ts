import type { z } from "zod";
import {
  asAdmin,
  COUPON_CALL_DEADLINE_MS,
  type AdminCall,
  type AdminFailure,
} from "./admin-call";
import {
  couponIdSchema,
  couponInputSchema,
  expectedUpdatedAtSchema,
  type CouponField,
  type ParsedCouponInput,
} from "./input";
import { windowNamesCoupon } from "@/lib/promo/names-coupon";
import { couponDiscountCents, eurosToCents } from "./rules";

export { couponInputSchema } from "./input";
export type { CouponField, CouponInput, CouponUpdateInput } from "./input";

/**
 * Creating, editing and switching a coupon (`coupons`). It is what
 * `createCoupon`, `updateCoupon` and `setCouponActive` run.
 *
 * SERVER ONLY, and deliberately not a `"use server"` module: the actions are a
 * thin door onto this, and the reason it is apart is `deadlineMs`, which a test
 * must be able to shorten while every argument of an action comes from the
 * browser.
 *
 * THE ONLY WRITER OF THE TABLE. A coupon decides what a client is charged, so
 * the write is here, with the service key, after the checks that matter:
 *
 *  - WHO: an administrator, asked of the server (`asAdmin`, see `admin-call.ts`
 *    for the deadline and the failure keys), before anything is validated.
 *  - WHAT: the fields of the form and no other key (`couponInputSchema` is
 *    strict). `created_by`, `created_at`, the id and the uses are never taken
 *    from the browser: `created_by` is the administrator of the verified
 *    session, and an edit never touches it.
 *  - WHICH: an id that is a uuid and a row that exists, a code nobody has, the
 *    services, session types and segment it names (they must exist), and a
 *    discount that can apply to something.
 *  - THE EDIT IS OF THE COUPON SHE WAS SHOWN: an edit may carry the
 *    `updatedAt` the form opened with (`expectedUpdatedAt`) and then only
 *    lands on a coupon that still has it, else it is `stale`: two
 *    administrators editing one coupon no longer overwrite each other in
 *    silence.
 *  - AN EDIT NEVER SWITCHES: `active` belongs to `setCouponActive` once the
 *    coupon exists. The form still sends the switch it was opened with, and
 *    an edit ignores it (see the write): a stale form must not turn back on
 *    a coupon somebody switched off meanwhile.
 *
 * NOTHING DELETES A COUPON, on purpose, and there is no action for it: a
 * coupon that was used is history (a redemption points at it and the foreign
 * key is RESTRICT), and one nobody used yet is switched off like any other. A
 * test (`coupons-writes.test.ts`) reads the source and fails if anything but
 * this module writes the table, or if anything deletes from it.
 *
 * The site's cache is NOT dropped here: this module stays free of Next's cache.
 * The outcome says `written` (the row was written, or a write was begun and
 * nobody knows how it ended), and the door (`app/actions/coupons.ts`) drops the
 * promotional window's tag (`promo-modal`, `app/lib/promo/refresh.ts`) on it.
 *
 * A CODE A WINDOW NAMES CANNOT CHANGE. A welcome window announces a coupon by
 * its code, so renaming that coupon would turn the window off without a word
 * (it would name nothing). A code change is refused with `code_in_window` while
 * any saved window names the old code (`windowNamesCoupon`, every row of
 * `promo_windows`, switched on or not); the administrator changes the window
 * first. A read of the windows that fails never blocks the edit.
 */

export type CouponSaveError =
  | AdminFailure
  /** The input is not what the form sends; see `field` for which part. */
  | "invalid"
  /** No coupon has that id. */
  | "not_found"
  /**
   * The coupon changed since the form opened (`expectedUpdatedAt` no longer
   * matches): nothing was written; the screen offers to reload it.
   */
  | "stale"
  /** Another coupon already has that code. */
  | "code_taken"
  /** The code cannot change once the coupon has been used (even by a booking since cancelled). */
  | "code_locked"
  /**
   * A welcome window (any row of `promo_windows`, on or off) names this coupon
   * by its code, so the code cannot change until no window names it (that
   * window would silently stop showing). The administrator changes the window
   * first.
   */
  | "code_in_window"
  | "unknown_service"
  | "unknown_tier"
  | "unknown_segment"
  /**
   * A discount no covered session type can take (a fixed amount, or a
   * percent, that would leave less than the bank's minimum on the dearest one
   * it covers, or nothing it covers is on sale at a price at all).
   */
  | "discount_never_applies";

/**
 * `updatedAt` is the instant this save wrote (UTC, milliseconds): what the
 * next edit of the same form should send as `expectedUpdatedAt`. The server
 * always answers with it; it is typed optional only so that a reply built by
 * hand (a test, a fake action) written before it existed stays valid. A caller
 * that finds it missing treats it as "no expectation" and reloads.
 */
export type CouponSaveReply =
  | { ok: true; id: string; code: string; updatedAt?: string }
  | { ok: false; error: CouponSaveError; field?: CouponField };

export type CouponActiveError = AdminFailure | "invalid" | "not_found";

export type CouponActiveReply =
  | { ok: true; id: string; active: boolean; updatedAt?: string }
  | { ok: false; error: CouponActiveError };

/**
 * What the action does with the answer: whether a write may have landed. True
 * when the coupon was written, or its write was begun and no answer came.
 */
export type CouponWriteOutcome<Reply> = { reply: Reply; written: boolean };

/** Create a coupon, or edit the one with this id. The door builds it. */
export type CouponSaveTarget =
  { mode: "create" } | { mode: "update"; id: unknown };

/** Postgres' code for a unique index: here, `coupons_code_key`. */
const UNIQUE_VIOLATION = "23505";

const isCodeTaken = (error: unknown): boolean => {
  const { code, message } = (error ?? {}) as {
    code?: unknown;
    message?: unknown;
  };
  return (
    code === UNIQUE_VIOLATION ||
    (typeof message === "string" && message.includes("coupons_code_key"))
  );
};

/**
 * Whether the database ITSELF answered the write with an error: a Postgres
 * error carries its SQLSTATE as a string `code`. An error with none (a
 * gateway's 502 or 504 with a text body, a connection that broke) says
 * nothing about whether the row was committed behind it, so the write is
 * still counted as possibly landed (`call.wrote` stays true).
 */
const databaseAnswered = (error: unknown): boolean =>
  typeof (error as { code?: unknown } | null)?.code === "string" ||
  isCodeTaken(error);

const FIELDS = new Set(Object.keys(couponInputSchema.shape));

/** The first field of the form the schema found wrong, when it names one. */
function fieldOf(error: z.ZodError): CouponField | undefined {
  for (const issue of error.issues) {
    const head = issue.path[0];
    if (typeof head === "string" && FIELDS.has(head)) {
      return head as CouponField;
    }
  }
  return undefined;
}

/** The columns of a coupon the form edits, in the database's words. */
const rowOf = (input: ParsedCouponInput) => ({
  code: input.code,
  name: input.name,
  discount_type: input.discountType,
  discount_value: input.discountValue,
  service_ids: input.serviceIds,
  tier_ids: input.tierIds,
  starts_at: input.startsAt,
  ends_at: input.endsAt,
  max_redemptions: input.maxRedemptions,
  max_per_client: input.maxPerClient,
  eligibility: input.eligibility,
  active: input.active,
});

type TierRow = {
  id: string;
  service_id: string | null;
  price_eur: unknown;
  price_center_eur: unknown;
  active: boolean | null;
};

const TIER_COLUMNS = "id, service_id, price_eur, price_center_eur, active";

/**
 * What a session type costs on the website, in cents, or null when it has no
 * price: the web price, else the centre's (the booking form's own rule,
 * `priceOf` in `bookings/public-booking.ts`). `numeric` can arrive as text.
 */
function listCentsOf(tier: TierRow): number | null {
  const raw = tier.price_eur ?? tier.price_center_eur;
  const euros =
    typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
  const cents = eurosToCents(euros as number);
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

const asList = (rows: unknown) => (Array.isArray(rows) ? rows : []);

/**
 * Whether the discount could never be taken off anything the coupon covers,
 * for a percent as much as for a fixed amount: a 99 % coupon on treatments of
 * 99,00 EUR leaves 0,99 EUR, under the bank's minimum, and would be refused at
 * every payment.
 *
 * The coupon covers the session types it lists AND every session type of the
 * services it lists (the two add up, as `appliesToTier` reads them), or every
 * session type when both lists are empty. A listed session type on its own,
 * without its service, is allowed: a coupon for one treatment is exactly that.
 * Only ACTIVE session types count, and the question is put to the rules' own
 * `couponDiscountCents`, of the coupon's own type, for the most expensive of
 * them: a discount only gets easier as the price rises, so if it does not
 * apply there it applies nowhere. That is also stricter than "the amount is
 * not below the highest price": a 79,50 EUR coupon on an 80 EUR treatment
 * leaves 0,50 EUR and would never work. Covering nothing that is on sale at a
 * price is the same answer: the coupon would never take anything off.
 */
async function couponNeverApplies(
  call: AdminCall,
  input: ParsedCouponInput,
  listed: TierRow[],
): Promise<boolean> {
  const { db } = call;
  const covered = new Map<string, TierRow>();
  for (const tier of listed) covered.set(tier.id, tier);

  if (input.serviceIds.length > 0) {
    const ofServices = await call.paged<TierRow>(
      "read the session types of the services",
      "the session types of the services",
      (from, to) =>
        db
          .from("service_tiers")
          .select(TIER_COLUMNS)
          .in("service_id", input.serviceIds)
          .order("id", { ascending: true })
          .range(from, to),
    );
    for (const tier of ofServices) covered.set(tier.id, tier);
  } else if (input.tierIds.length === 0) {
    const all = await call.paged<TierRow>(
      "read the session types",
      "the session types",
      (from, to) =>
        db
          .from("service_tiers")
          .select(TIER_COLUMNS)
          .eq("active", true)
          .order("id", { ascending: true })
          .range(from, to),
    );
    for (const tier of all) covered.set(tier.id, tier);
  }

  let highest: number | null = null;
  for (const tier of covered.values()) {
    if (tier.active !== true) continue;
    const cents = listCentsOf(tier);
    if (cents !== null && (highest === null || cents > highest))
      highest = cents;
  }
  if (highest === null) return true;
  return (
    couponDiscountCents(
      {
        discount_type: input.discountType,
        discount_value: input.discountValue,
      },
      highest,
    ) === null
  );
}

/**
 * What the coupon points at has to exist: its services (in its scope and in
 * its conditions), its session types and its segment (the arrays cannot hold a
 * foreign key, so this is the only place a stale id is caught), and its
 * discount has to be able to apply. Null when all is well, else the key of the
 * first thing wrong (and the field, when it is not the key's usual one: a
 * service named in the conditions is under `eligibility`).
 */
async function checkReferences(
  call: AdminCall,
  input: ParsedCouponInput,
): Promise<{ error: CouponSaveError; field?: CouponField } | null> {
  const { db } = call;

  const inConditions =
    input.eligibility.kind === "conditions"
      ? input.eligibility.conditions.services
      : [];
  const services = [...new Set([...input.serviceIds, ...inConditions])];
  if (services.length > 0) {
    const found = asList(
      await call.rows(
        "read the services",
        db.from("service_settings").select("id").in("id", services),
      ),
    ).map((row) => (row as { id: string }).id);
    const missing = services.filter((id) => !found.includes(id));
    if (missing.length > 0) {
      return missing.every((id) => !input.serviceIds.includes(id))
        ? { error: "unknown_service", field: "eligibility" }
        : { error: "unknown_service" };
    }
  }

  let listed: TierRow[] = [];
  if (input.tierIds.length > 0) {
    listed = asList(
      await call.rows(
        "read the session types",
        db.from("service_tiers").select(TIER_COLUMNS).in("id", input.tierIds),
      ),
    ) as TierRow[];
    const found = new Set(listed.map((tier) => tier.id.toLowerCase()));
    if (input.tierIds.some((id) => !found.has(id))) {
      return { error: "unknown_tier" };
    }
  }

  if (input.eligibility.kind === "segment") {
    const segment = await call.rows(
      "read the segment",
      db
        .from("campaign_segments")
        .select("id")
        .eq("id", input.eligibility.segmentId)
        .maybeSingle(),
    );
    if (!segment) return { error: "unknown_segment" };
  }

  if (await couponNeverApplies(call, input, listed)) {
    return { error: "discount_never_applies" };
  }
  return null;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Creates a coupon or edits one, with every check above. Never throws, and
 * always answers within `deadlineMs`: when the time is up it answers `timeout`
 * and BEGINS nothing more. A write already on its way is not called back,
 * which is why `timeout` means "it may or may not have been saved" and the
 * screen says so.
 *
 * An edit: the same checks as a creation, and the code changes only while the
 * coupon has NO redemption row at all, cancelled bookings included (a row is
 * the record of a use; the code is what clients typed and what the history
 * names). The check is not atomic with the write, which is harmless: a
 * redemption keeps the code it was made under, so one that lands in between
 * only leaves a coupon whose code is newer than a row's snapshot. The row is
 * written with `updated_at` set here (the table has no trigger), and with
 * neither `created_by` nor `created_at`: an edit never changes who made it.
 *
 * AN EDIT WRITES NO `active`: the switch belongs to `setCouponActive`. The
 * form opens with the coupon's switch and sends it back, and an edit made
 * from a form that has been open for an hour would otherwise turn on again a
 * coupon somebody switched off in the meantime (or off one switched on). On
 * a creation `active` is written as sent.
 *
 * `expectedUpdatedAt` (an edit only; refused on a creation) conditions the
 * write on the coupon still having that `updated_at`, the very condition of
 * the `UPDATE`, so there is no gap between a check and the write. No row
 * written means the coupon is either gone (`not_found`) or has changed since
 * the form opened (`stale`), and a second read tells which. `updated_at` is
 * always written here with millisecond precision, so equality with what
 * `getCoupon` returned is exact; a row inserted by hand with microseconds
 * would never match and would stay `stale` until saved without it.
 */
export async function saveCouponCore(
  accessToken: string | null,
  target: CouponSaveTarget,
  raw: unknown,
  { deadlineMs = COUPON_CALL_DEADLINE_MS }: { deadlineMs?: number } = {},
): Promise<CouponWriteOutcome<CouponSaveReply>> {
  const run = await asAdmin(
    accessToken,
    deadlineMs,
    "save the coupon",
    async (call): Promise<CouponSaveReply> => {
      const refused = (
        error: CouponSaveError,
        field?: CouponField,
      ): CouponSaveReply =>
        field ? { ok: false, error, field } : { ok: false, error };

      // What the form was shown is read apart from the form: it is not one of
      // its fields. On a creation the key is left in, and the strict schema
      // refuses it like any other.
      let formRaw = raw;
      let expected: string | null | undefined;
      if (
        target.mode === "update" &&
        isObject(raw) &&
        "expectedUpdatedAt" in raw
      ) {
        const { expectedUpdatedAt, ...rest } = raw;
        const parsed = expectedUpdatedAtSchema.safeParse(expectedUpdatedAt);
        if (!parsed.success) return refused("invalid");
        expected = parsed.data;
        formRaw = rest;
      }

      const form = couponInputSchema.safeParse(formRaw);
      const id =
        target.mode === "update" ? couponIdSchema.safeParse(target.id) : null;
      if (!form.success) return refused("invalid", fieldOf(form.error));
      if (id && !id.success) return refused("invalid");
      const input = form.data;
      const { db } = call;

      // An edit starts from the row it edits: it has to exist, and its code
      // is only free to change while nothing has used it.
      let codeChanged = true;
      if (id?.success) {
        const current = (await call.rows(
          "read the coupon",
          db.from("coupons").select("id, code").eq("id", id.data).maybeSingle(),
        )) as { code: string } | null;
        if (!current) return refused("not_found");
        codeChanged = current.code !== input.code;
        if (codeChanged) {
          const uses = asList(
            await call.rows(
              "read the uses of the coupon",
              db
                .from("coupon_redemptions")
                .select("id")
                .eq("coupon_id", id.data)
                .limit(1),
            ),
          );
          if (uses.length > 0) return refused("code_locked", "code");
          // A window announces a coupon by its code: renaming that coupon
          // would switch the window off without a word. Asked of every saved
          // window, switched on or not; a read that fails never blocks.
          if (await windowNamesCoupon(call, current.code)) {
            return refused("code_in_window", "code");
          }
        }
      }

      const wrong = await checkReferences(call, input);
      if (wrong) return refused(wrong.error, wrong.field);

      const { code, active, ...fields } = rowOf(input);
      const updatedAt = new Date().toISOString();

      // From here on the write is on its way: if nobody answers, it may land.
      call.wrote = true;
      let saved;
      if (id?.success) {
        const edit = db
          .from("coupons")
          .update({
            // An unchanged code is not rewritten: nothing to collide with.
            ...(codeChanged ? { code } : {}),
            // No `active`: see above.
            ...fields,
            updated_at: updatedAt,
          })
          .eq("id", id.data);
        saved = await call.run(
          "save the coupon",
          (expected ? edit.eq("updated_at", expected) : edit).select(
            "id, code",
          ),
        );
      } else {
        saved = await call.run(
          "save the coupon",
          db
            .from("coupons")
            .insert({
              code,
              ...fields,
              active,
              created_by: call.admin.userId,
              updated_at: updatedAt,
            })
            .select("id, code")
            .single(),
        );
      }

      if (saved.error) {
        if (databaseAnswered(saved.error)) call.wrote = false;
        if (isCodeTaken(saved.error)) return refused("code_taken", "code");
        console.error("[coupons] could not save the coupon:", saved.error);
        return refused("failed");
      }
      const row = (Array.isArray(saved.data) ? saved.data[0] : saved.data) as
        { id: string; code: string } | null | undefined;
      if (!row) {
        call.wrote = false;
        if (!id?.success) {
          // A creation always answers with its row: this is the database's
          // failure.
          return refused("failed");
        }
        // An edit that matched nothing: the coupon is gone, or (with an
        // expectation) it is no longer the one the form was opened on.
        if (!expected) return refused("not_found");
        const still = await call.rows(
          "read the coupon again",
          db.from("coupons").select("id").eq("id", id.data).maybeSingle(),
        );
        return refused(still ? "stale" : "not_found");
      }
      return { ok: true, id: row.id, code: row.code, updatedAt };
    },
  );

  if (!run.done) {
    return {
      reply: {
        ok: false,
        // A call that saves reads no table that can outgrow a read (the
        // session types are tens): if one ever did, it is a failure.
        error: run.error === "too_large" ? "failed" : run.error,
      },
      written: run.wrote,
    };
  }
  return { reply: run.value, written: run.wrote };
}

/**
 * Switches a coupon on or off. It writes `active` and `updated_at` and
 * nothing else (not even the dates or the code), so the switch in the list
 * can never undo an edit somebody else was making, and a coupon that is off
 * keeps everything it had. It is the ONLY writer of `active` once a coupon
 * exists: an edit leaves the switch alone. It bumps `updated_at`, so a form
 * opened before it is `stale` on its next save (the screen reloads it, and
 * the switch it shows is then the current one). The id must be a uuid and the
 * switch a real boolean (`"true"` is refused).
 */
export async function setCouponActiveCore(
  accessToken: string | null,
  couponId: unknown,
  active: unknown,
  { deadlineMs = COUPON_CALL_DEADLINE_MS }: { deadlineMs?: number } = {},
): Promise<CouponWriteOutcome<CouponActiveReply>> {
  const run = await asAdmin(
    accessToken,
    deadlineMs,
    "switch the coupon",
    async (call): Promise<CouponActiveReply> => {
      const id = couponIdSchema.safeParse(couponId);
      if (!id.success || typeof active !== "boolean") {
        return { ok: false, error: "invalid" };
      }

      const updatedAt = new Date().toISOString();
      call.wrote = true;
      const saved = await call.run(
        "switch the coupon",
        call.db
          .from("coupons")
          .update({ active, updated_at: updatedAt })
          .eq("id", id.data)
          .select("id"),
      );
      if (saved.error) {
        if (databaseAnswered(saved.error)) call.wrote = false;
        console.error("[coupons] could not switch the coupon:", saved.error);
        return { ok: false, error: "failed" };
      }
      if (asList(saved.data).length === 0) {
        call.wrote = false;
        return { ok: false, error: "not_found" };
      }
      return { ok: true, id: id.data, active, updatedAt };
    },
  );

  if (!run.done) {
    return {
      reply: {
        ok: false,
        error: run.error === "too_large" ? "failed" : run.error,
      },
      written: run.wrote,
    };
  }
  return { reply: run.value, written: run.wrote };
}
