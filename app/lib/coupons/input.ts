import { z } from "zod";
import {
  COUPON_MAX_SERVICES,
  SERVICE_ID_PATTERN,
  couponEligibilitySchema,
} from "./eligibility";
import { isCouponLive, normalizeCouponCode } from "./rules";

/**
 * What the dashboard's form may send to create or edit a coupon, and nothing
 * else: `couponInputSchema`, strict at the top and in every object it holds.
 * A key it does not know (an id, a status, a counter, `created_by`) refuses
 * the whole save instead of being quietly dropped.
 *
 * PURE, and apart from `save.ts` on purpose: the form checks the same schema
 * in the browser, and `save.ts` imports the admin client, which a client
 * bundle must never reach. `save.ts` re-exports it, so a server caller can
 * take it from either. A test follows the imports of this file and fails if
 * one ever leads to a server-only module.
 *
 * Every CHECK of the table is mirrored here (`insforge/migrations/
 * 20261128_coupons.sql`), so a value the database would refuse is a field
 * error the screen can name and not an opaque "could not save": the code's
 * shape, the name's length, 1..99 for a percent, a positive whole number of
 * CENTS that fits a Postgres `integer` for a fixed amount, an end strictly
 * after the start, and the limits' lower bounds. What needs the database (the
 * code is free, the services and session types exist, the segment exists, a
 * fixed amount that could apply somewhere) is in `save.ts`.
 *
 * Money is integer cents, as everywhere in the coupon rules. The form converts
 * euros once, at its edge (`eurosToCents`).
 */

export const COUPON_NAME_MAX = 80;
/** The most a Postgres `integer` holds: `discount_value` and `max_redemptions`. */
export const COUPON_INT_MAX = 2_147_483_647;
export { COUPON_MAX_SERVICES };
export const COUPON_MAX_TIERS = 100;
/** A sanity bound on one client's uses, not a business rule. */
export const COUPON_MAX_PER_CLIENT = 1_000;

/**
 * Dates inside this window only. Postgres has no year 0 and a bound in the
 * year 9999 is a typo, not a campaign; either would come back from the
 * database as an opaque failure.
 */
const EARLIEST_MS = Date.UTC(2000, 0, 1);
const LATEST_MS = Date.UTC(2100, 0, 1);

/**
 * Whether the RULES read this text as a bound. `rules.ts` keeps its own
 * pattern private, and a second copy here would drift, so the question is put
 * to `isCouponLive` itself: asked at the latest instant a Date can hold, a
 * coupon with only this START is live exactly when the start was readable,
 * and asked at the earliest, a coupon with only this END is live exactly when
 * the end was readable. What is stored is then what the judge reads.
 */
const MOST_FUTURE = new Date(8.64e15);
const MOST_PAST = new Date(-8.64e15);
const readableStart = (text: string) =>
  isCouponLive({ active: true, starts_at: text, ends_at: null }, MOST_FUTURE);
const readableEnd = (text: string) =>
  isCouponLive({ active: true, starts_at: null, ends_at: text }, MOST_PAST);

/**
 * What a bound looks like to this schema: a calendar day, a time, and a ZONE
 * (`Z` or `+hh:mm`). A bare date is refused: its meaning (UTC midnight, for
 * the rules) is not what an administrator means by "until the 31st", and the
 * form sends the end of the Canary day as an instant (`canaryDayEnd`).
 */
const INSTANT =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:Z|[+-](\d{2}):(\d{2}))$/;

/**
 * Whether the text is an instant that SAYS what it means: every field is a
 * real one and the calendar date and the time come back out of `Date` as they
 * went in. `Date` rolls an impossible date over to the next month
 * (`2026-02-30` becomes the 2nd of March), so without this the coupon would
 * quietly start or end on another day than the one typed.
 */
function isRealInstant(text: string): boolean {
  const m = INSTANT.exec(text);
  if (!m) return false;
  const [year, month, day, hour, minute] = [1, 2, 3, 4, 5].map((i) =>
    Number(m[i]),
  ) as [number, number, number, number, number];
  const second = m[6] === undefined ? 0 : Number(m[6]);
  const at = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  const real =
    at.getUTCFullYear() === year &&
    at.getUTCMonth() === month - 1 &&
    at.getUTCDate() === day &&
    at.getUTCHours() === hour &&
    at.getUTCMinutes() === minute &&
    at.getUTCSeconds() === second;
  const zoneHour = m[7] === undefined ? 0 : Number(m[7]);
  const zoneMinute = m[8] === undefined ? 0 : Number(m[8]);
  return real && zoneHour <= 23 && zoneMinute <= 59;
}

/**
 * A bound as the column stores it: an instant with its zone, every value
 * written out in full UTC (`toISOString`) so no instant ever depends on the
 * time zone of the session that writes it.
 */
const bound = (readable: (text: string) => boolean) =>
  z
    .string()
    .refine(isRealInstant, "instantRequired")
    .refine(readable, "unreadableDate")
    .refine((text) => {
      const at = Date.parse(text);
      return at >= EARLIEST_MS && at <= LATEST_MS;
    }, "dateOutOfRange")
    .transform((text) => new Date(Date.parse(text)).toISOString())
    .nullable();

/**
 * The same two bounds for anything else that opens and closes on dates the
 * way a coupon does (the promotional window: `app/lib/promo/schema.ts`). One
 * definition of "an instant that says what it means", so the window and the
 * coupon it announces read their dates by the same rules.
 */
export const startBoundSchema = bound(readableStart);
export const endBoundSchema = bound(readableEnd);

const noRepeats = (list: readonly string[]) =>
  new Set(list).size === list.length;

/**
 * A coupon's id as every lookup wants it: a uuid in lower case (Postgres
 * prints them that way and the code compares text), and not the nil uuid,
 * which Zod accepts and no row has.
 */
export const couponIdSchema = z
  .uuid()
  .refine((id) => id !== "00000000-0000-0000-0000-000000000000")
  .transform((id) => id.toLowerCase());

/**
 * What an edit says it was shown: the `updatedAt` of the coupon as the read
 * gave it (`getCoupon`, or the `updatedAt` of the save before), an instant in
 * UTC with milliseconds (`2026-11-28T14:40:00.123Z`), exactly what
 * `toISOString` writes. Anything else, a date that rolls over included, is
 * refused: it is compared for equality with the row's own `updated_at`, which
 * this code always writes with milliseconds, so a looser reading could never
 * match. `null` and `undefined` mean "no expectation" (the guard is off).
 */
export const expectedUpdatedAtSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine((text) => {
    // A text `Date` cannot read must be refused, not thrown at: `toISOString`
    // throws on an invalid date, and a refinement still runs after the
    // pattern has failed.
    const at = Date.parse(text);
    return Number.isFinite(at) && new Date(at).toISOString() === text;
  })
  .nullish();

export const couponInputSchema = z
  .strictObject({
    code: z
      .string()
      .refine((raw) => normalizeCouponCode(raw) !== null, "invalidCode")
      .transform((raw) => normalizeCouponCode(raw) ?? raw),
    name: z
      .string()
      .trim()
      .min(1)
      .max(COUPON_NAME_MAX)
      .refine((text) => !/\p{Cc}/u.test(text), "controlCharacters"),
    discountType: z.enum(["percent", "fixed"]),
    discountValue: z.number().int().min(1).max(COUPON_INT_MAX),
    serviceIds: z
      .array(z.string().regex(SERVICE_ID_PATTERN))
      .max(COUPON_MAX_SERVICES)
      .refine(noRepeats, "repeated"),
    tierIds: z
      .array(z.uuid().transform((id) => id.toLowerCase()))
      .max(COUPON_MAX_TIERS)
      .refine(noRepeats, "repeated"),
    startsAt: bound(readableStart),
    endsAt: bound(readableEnd),
    maxRedemptions: z.number().int().min(1).max(COUPON_INT_MAX).nullable(),
    maxPerClient: z.number().int().min(1).max(COUPON_MAX_PER_CLIENT),
    eligibility: couponEligibilitySchema,
    active: z.boolean(),
  })
  .superRefine((value, ctx) => {
    // The table's `coupons_discount_check`: a percent leaves something to pay
    // (1..99, never a free session) and a fixed amount is in cents.
    if (value.discountType === "percent" && value.discountValue > 99) {
      ctx.addIssue({
        code: "custom",
        path: ["discountValue"],
        message: "percentOutOfRange",
      });
    }
    // The table's `coupons_dates_check` is strict: an end that equals the
    // start is an empty window.
    if (
      value.startsAt !== null &&
      value.endsAt !== null &&
      Date.parse(value.endsAt) <= Date.parse(value.startsAt)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["endsAt"],
        message: "endBeforeStart",
      });
    }
  });

/** What the form sends (the code in any case, tier ids in any case). */
export type CouponInput = z.input<typeof couponInputSchema>;
/** What the schema hands the save: the code in capitals, bounds in UTC. */
export type ParsedCouponInput = z.output<typeof couponInputSchema>;
/** A field of the form, for the screen to mark when the save names one. */
export type CouponField = keyof CouponInput;

/**
 * An edit's input: the form, and optionally what the form was shown. When
 * `expectedUpdatedAt` is given the write only lands on a coupon that still has
 * that `updated_at`, else the answer is `stale`. It is read apart from the
 * form's own strict schema (and refused on a creation, where there is nothing
 * to be stale against).
 */
export type CouponUpdateInput = CouponInput & {
  expectedUpdatedAt?: string | null;
};
