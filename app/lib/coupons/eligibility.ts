import { z } from "zod";
import { campaignAudienceSchema } from "@/lib/schemas";
import { EMPTY_AUDIENCE } from "@/types/campaign";
import type { SegmentConditions } from "@/types/campaign";

/**
 * Who may use a coupon: the `eligibility` jsonb column of `coupons`.
 *
 * It reuses what campaigns already have instead of a second engine: either
 * the SHAPE of a segment's conditions (new clients, subscribed to the
 * newsletter, services booked, last booking), written in the coupon itself, or
 * a saved segment of Campaigns by its id (a filter or a hand-made list). This
 * file only says what the stored value is and reads it back; the judge that
 * decides about a person is elsewhere.
 *
 * NOTE for whoever writes that judge. In a coupon, `neverBooked` ("new
 * client") is NOT the campaign audience's `bookingsCount === 0`. That count
 * also holds drafts and pending bookings, and a client is promoted to
 * `client` the moment her booking turns `pending`, BEFORE she pays, so judged
 * that way nobody would ever be new at the payment step. In a coupon context
 * `neverBooked` means: no CONFIRMED or COMPLETED booking under that e-mail,
 * leaving out the booking that is being paid (design 2026-11-28, §11 rule 3).
 * An abandoned draft and a cancelled booking still leave her new; a confirmed
 * one does not. Feed `conditionsMatch` a `bookingsCount` counted that way.
 */

/**
 * The shape of a service id: the site's own slugs (`manual-therapies`), read
 * from `service_settings` on 2026-11-28. Ids go into an `in(...)` filter, so
 * the characters that filter treats as syntax (commas, quotes, parentheses)
 * are refused before a read is ever built from them. Here and not in
 * `input.ts` because that file imports this one.
 */
export const SERVICE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
/** The most services a coupon may name, in its scope or in its conditions. */
export const COUPON_MAX_SERVICES = 20;

export type CouponEligibility =
  | { kind: "everyone" }
  | { kind: "conditions"; conditions: SegmentConditions }
  | { kind: "segment"; segmentId: string };

/**
 * The conditions a coupon may carry. They are the campaign audience's, minus
 * what has no meaning here: a hand-made list is the `segment` kind (the people
 * live in the segment, not copied into the coupon), and `sendLocale` is
 * obsolete. Built from `campaignAudienceSchema` and not from
 * `segmentConditionsSchema` because the latter has refinements, which Zod
 * will not `omit`. Strict, so the removed keys and any other are an error
 * rather than something quietly dropped; `lastBooking` is strict as well (it
 * is the one nested object, taken from the reused schema so its limits stay
 * the audience's).
 *
 * LIMIT of reusing it: this schema moves with `campaignAudienceSchema`. A new
 * REQUIRED field there would make every coupon already stored fail to parse,
 * and the coupon would then read as unreadable and reach nobody (it fails
 * closed, which is safe but silent). `eligibility.test.ts` has a tripwire for
 * it ("the conditions a coupon stores..."): give the new field a default in
 * the audience schema, or make it optional, before it ships.
 */
const couponConditionsSchema = campaignAudienceSchema
  .omit({ manualIds: true, manualOnly: true, sendLocale: true })
  .extend({
    lastBooking: campaignAudienceSchema.shape.lastBooking
      .unwrap()
      .strict()
      .nullable(),
    // The campaign audience takes any text here (up to fifty of them). A
    // coupon's are checked against `service_settings` when it is saved, in an
    // `in(...)` filter, so they have the SHAPE of a service id and no more of
    // them than a coupon may name (`save.ts` makes sure each one exists).
    services: z
      .array(z.string().regex(SERVICE_ID_PATTERN))
      .max(COUPON_MAX_SERVICES),
  })
  .strict();

const NIL_UUID = "00000000-0000-0000-0000-000000000000";

/**
 * A segment's id as the lookup wants it: lower case (Postgres prints uuids in
 * lower case and the lookup is a text comparison, so a pasted capital would
 * miss), and never the nil uuid, which Zod's `uuid()` accepts but no row has.
 */
const segmentIdSchema = z
  .uuid()
  .refine((id) => id !== NIL_UUID)
  .transform((id) => id.toLowerCase());

/**
 * Strict at the top and in every object it holds (the conditions and their
 * `lastBooking`): one more key anywhere refuses the whole value. What it
 * returns has the segment id in lower case.
 */
export const couponEligibilitySchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("everyone") }),
  z.strictObject({
    kind: z.literal("conditions"),
    conditions: couponConditionsSchema,
  }),
  z.strictObject({ kind: z.literal("segment"), segmentId: segmentIdSchema }),
]);

/**
 * Reads the stored value. Null means UNREADABLE (null, `{}`, a string, a
 * shape from some other version, one key too many), and the judge must then
 * fail CLOSED: nobody qualifies. It never falls back to "everyone": a coupon
 * meant for new clients must not open to the world because its column was
 * damaged. Never throws.
 */
export function parseEligibility(raw: unknown): CouponEligibility | null {
  try {
    const parsed = couponEligibilitySchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * The conditions the dashboard offers, every other field at the NEUTRAL value
 * of a campaign audience (`EMPTY_AUDIENCE`, the one the segment code uses):
 * "new clients only" (`neverBooked`, on unless said otherwise) and "subscribed
 * to the newsletter" (`newsletter: true`). Neither on is no restriction at
 * all, which the dashboard offers as "everyone" instead. Fresh arrays every
 * call, so a caller cannot change the next one's by mutating hers.
 */
export function newClientConditions(
  options: { newClients?: boolean; newsletterOnly?: boolean } = {},
): SegmentConditions {
  const { newClients = true, newsletterOnly = false } = options;
  return {
    language: EMPTY_AUDIENCE.language,
    newsletter: newsletterOnly ? true : EMPTY_AUDIENCE.newsletter,
    services: [],
    lastBooking: EMPTY_AUDIENCE.lastBooking,
    neverBooked: newClients,
    hasBooked: EMPTY_AUDIENCE.hasBooked,
  };
}

/**
 * The labels of the dashboard's list, one stable key each so the screen can
 * translate them: what the coupon is for, in the two things the form offers.
 * `custom` is conditions the form does not build (language, services, last
 * booking...), `segment` is a saved segment of Campaigns, `unreadable` is a
 * value `parseEligibility` could not read (the coupon reaches nobody).
 */
export type EligibilityKey =
  | "everyone"
  | "new"
  | "newsletter"
  | "new_newsletter"
  | "custom"
  | "segment"
  | "unreadable";

export function describeEligibilityKey(
  eligibility: CouponEligibility | null,
): EligibilityKey {
  if (eligibility === null) return "unreadable";
  if (eligibility.kind === "everyone") return "everyone";
  if (eligibility.kind === "segment") return "segment";

  const c = eligibility.conditions;
  // `hasBooked` is optional (stored jsonb may lack it) and `newsletter` and
  // `neverBooked` only restrict when true: absent, false and null read alike.
  const other =
    c.language !== "any" ||
    c.services.length > 0 ||
    c.lastBooking !== null ||
    c.hasBooked === true ||
    c.manualOnly === true ||
    (c.manualIds?.length ?? 0) > 0;
  if (other) return "custom";

  const isNew = c.neverBooked === true;
  const subscribed = c.newsletter === true;
  if (isNew && subscribed) return "new_newsletter";
  if (isNew) return "new";
  if (subscribed) return "newsletter";
  return "everyone";
}
