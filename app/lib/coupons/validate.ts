import { getAdminClient } from "@/lib/insforge-admin";
import { conditionsMatch } from "@/lib/campaigns/conditions";
import { readAllPages } from "@/lib/campaigns/paged-read";
import {
  normalizeSegmentConditions,
  segmentKindOf,
} from "@/lib/campaigns/segment-conditions";
import { segmentConditionsSchema } from "@/lib/schemas";
import type { CampaignAudience, SegmentConditions } from "@/types/campaign";
import { normalizeEmail } from "@/utils/contact";
import { parseEligibility } from "./eligibility";
import { loadBuyerFacts, type BuyerFacts } from "./facts";
import {
  appliesToTier,
  bestCharge,
  couponDiscountCents,
  isCouponLive,
  normalizeCouponCode,
  publicReasonOf,
} from "./rules";
import type {
  CouponRejection,
  CouponRow,
  CouponVerdict,
  PublicCouponVerdict,
} from "./types";

/**
 * THE judge of a coupon: given a code, a treatment, a price and who is paying,
 * it says whether the coupon may be used and what the booking then costs. The
 * payment step (`previewCoupon`), the last step of the form and the checkout
 * all ask this one function, so what is shown, what is accepted and what is
 * charged cannot drift apart. The pure rules live in `rules.ts` and
 * `eligibility.ts`; this file is the part that reads the database.
 *
 * Every refusal fails CLOSED and never throws: a coupon is a discount, so
 * whatever cannot be read or decided costs the client the discount, never the
 * centre a wrong one. The checks run in a fixed order and the FIRST that fails
 * is the answer (a coupon that is expired and for another treatment says
 * `expired`).
 *
 * Two answers, two audiences. `reason` is for the team and must never reach
 * the browser; `publicReason` (`publicReasonOf`) says less on purpose, so the
 * form does not reveal WHICH personal condition a stranger failed. Callers send
 * only `publicReason`.
 *
 * This is a best-effort check, not the lock. The usage counts here are read
 * without a lock, so two people can both be told yes for the last use; the
 * database function `reserve_coupon` takes the lock when the checkout opens
 * and decides again, and its answer wins.
 *
 * Her history is the coupon's own, not the campaigns' count. A saved segment
 * used as a coupon's audience counts "never booked", "has booked", the services
 * and the "last booking" over CONFIRMED and COMPLETED bookings only
 * (`loadBuyerFacts`), while the segment screen's own counts (the audience
 * resolver) also include pending ones. The same segment can therefore list a
 * person as a booker and still let her use a "new clients" coupon; the
 * dashboard says so wherever it shows a coupon's audience.
 *
 * LATENCY. The worst path is eight requests in sequence: the coupon (1), a
 * saved segment (1), her contact (2: a page and the empty page that ends the
 * read), her bookings (2: the two reads, by contact and by address, run side
 * by side), and the uses (2). It was about 0.45 s on the live database, well
 * inside the 3 s the preview gives itself; if that budget ever hurts, the
 * contact read can be one bounded request and the uses can be read alongside
 * the eligibility.
 *
 * SERVER ONLY: it reads through the admin client.
 */

type Db = ReturnType<typeof getAdminClient>["database"];

export type JudgeInput = {
  /** What was typed (or stored by the browser): anything, it is normalised. */
  code: unknown;
  serviceId: string;
  /** The booking's session type (`bookings.tier_id`), never the body's. */
  tierId: string;
  /** The list price of that session type, in cents. */
  listCents: number;
  /** The online discount (`app_settings.payments`), in percent. */
  onlineDiscountPercent: number;
  /**
   * The booking's address. Null (or empty) is only a guard: the payment step
   * always has it. Without it a coupon with personal conditions is refused.
   */
  email: string | null;
  /**
   * The booking being paid, for the USAGE COUNTS only: its own redemption is
   * left out of both counts (she may come back from the bank and pay again,
   * and must never be locked out by her own earlier use, as `reserve_coupon`
   * does). It must be a claim-verified booking (`holdsClaim`), of the same
   * address, whose status is draft or pending, NEVER a value taken from a
   * request body. The judge does not use it for her history: a booking id
   * that could shape who counts as a new client would let a returning client
   * pass her own confirmed booking's id and look new.
   */
  bookingId?: string | null;
  now?: Date;
};

export type LoadBuyerFacts = (
  email: string,
  options: { excludeBookingId: string | null },
) => Promise<BuyerFacts | "failed">;

export type JudgeDeps = {
  db?: Db;
  /** Defaults to `loadBuyerFacts` over `db`; tests hand in their own. */
  loadFacts?: LoadBuyerFacts;
};

const COUPON_COLUMNS =
  "id, code, name, discount_type, discount_value, service_ids, tier_ids, starts_at, ends_at, max_redemptions, max_per_client, eligibility, active";

function refuse(reason: CouponRejection): CouponVerdict {
  return { ok: false, reason, publicReason: publicReasonOf(reason) };
}

export async function judgeCoupon(
  input: JudgeInput,
  deps: JudgeDeps = {},
): Promise<CouponVerdict> {
  try {
    return await judge(input, deps);
  } catch (error) {
    // Anything unforeseen (a read that throws, a row of a shape nobody
    // expected) is "could not check": she pays the normal price and nothing
    // is spent. Never the exception itself: it may name a table or a column.
    console.error("[judgeCoupon] unexpected failure", error);
    return refuse("could_not_check");
  }
}

/**
 * What the browser may hear about a verdict: explicit fields only (see
 * `PublicCouponVerdict`), never the row, never the team's `reason`. The list
 * price is the charge plus what was taken off (`bestCharge` takes off with ONE
 * discount at a time, so the three always add up to it).
 */
export function toPublicVerdict(verdict: CouponVerdict): PublicCouponVerdict {
  if (!verdict.ok) return { ok: false, reason: verdict.publicReason };
  const { coupon, charge } = verdict;
  return {
    ok: true,
    code: coupon.code,
    discountType: coupon.discount_type,
    discountValue: coupon.discount_value,
    listCents:
      charge.chargeCents +
      charge.couponDiscountCents +
      charge.onlineDiscountCents,
    chargeCents: charge.chargeCents,
    couponDiscountCents: charge.couponDiscountCents,
    onlineDiscountCents: charge.onlineDiscountCents,
    source: charge.source,
    couponBeaten: charge.couponBeaten,
  };
}

async function judge(
  input: JudgeInput,
  deps: JudgeDeps,
): Promise<CouponVerdict> {
  // 1. The code, in the one shape codes are stored in.
  const code = normalizeCouponCode(input.code);
  if (code === null) return refuse("not_found");

  const db = deps.db ?? getAdminClient().database;

  // 2. The coupon.
  const { data, error } = await db
    .from("coupons")
    .select(COUPON_COLUMNS)
    .eq("code", code)
    .maybeSingle();
  if (error) {
    console.error("[judgeCoupon] coupon read failed", error.message);
    return refuse("could_not_check");
  }
  if (!data) return refuse("not_found");
  const coupon = data as CouponRow;

  // 3. Switched on and inside its dates. The team is told which of the three;
  // the public hears only "not valid".
  const now = input.now ?? new Date();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    return refuse("could_not_check");
  }
  const notLive = whyNotLive(coupon, now);
  if (notLive) return refuse(notLive);

  // 4. Covers this treatment.
  if (
    !appliesToTier(coupon, { serviceId: input.serviceId, tierId: input.tierId })
  ) {
    return refuse("not_for_treatment");
  }

  // 5. Leaves something to pay. A list price that is not a price is a bug of
  // the caller and says so ("could not check"), not "below the minimum".
  if (!Number.isSafeInteger(input.listCents) || input.listCents <= 0) {
    return refuse("could_not_check");
  }
  if (couponDiscountCents(coupon, input.listCents) === null) {
    return refuse("below_minimum");
  }

  const email =
    typeof input.email === "string" ? normalizeEmail(input.email) : null;
  const bookingId = input.bookingId ?? null;

  // 6. Who may use it.
  const notEligible = await judgeEligibility(coupon, {
    email,
    now,
    db,
    loadFacts:
      deps.loadFacts ??
      ((address, options) => loadBuyerFacts(address, { ...options, db })),
  });
  if (notEligible) return refuse(notEligible);

  // 7. Uses left, in total and for her.
  const exhausted = await judgeUsage(db, coupon, { email, bookingId });
  if (exhausted) return refuse(exhausted);

  // 8. What it comes to. The online discount may be the lower price: the
  // coupon is still accepted, `charge.couponBeaten` says it is not the one
  // applied, and the step explains it. `chargeCents` can be 0 on the online
  // path (a 100 % setting, which the settings forbid): the caller that opens
  // a payment refuses any charge of 0 or less, as `bestCharge` documents.
  const charge = bestCharge({
    listCents: input.listCents,
    onlineDiscountPercent: input.onlineDiscountPercent,
    coupon,
  });
  return { ok: true, coupon, charge };
}

/**
 * Which of the three ways a coupon can be off it is, or null when it is on.
 * `isCouponLive` answers only yes or no; the reason is found by asking it once
 * with only one bound, so the two can never disagree on a boundary. A bound
 * that cannot be read counts as not live, and lands in the side it is on.
 */
function whyNotLive(coupon: CouponRow, now: Date): CouponRejection | null {
  if (isCouponLive(coupon, now)) return null;
  if (coupon.active !== true) return "inactive";
  const startOnly = {
    active: true,
    starts_at: coupon.starts_at,
    ends_at: null,
  };
  return isCouponLive(startOnly, now) ? "expired" : "not_started";
}

type Buyer = {
  email: string | null;
  now: Date;
  db: Db;
  loadFacts: LoadBuyerFacts;
};

/**
 * Null when this buyer may use the coupon, else the reason. `everyone` needs
 * nothing of her; the other two kinds are about HER and need her address, and
 * a value that cannot be read reaches nobody (it never falls back to
 * "everyone": a coupon for new clients must not open to the world because its
 * column was damaged).
 */
async function judgeEligibility(
  coupon: CouponRow,
  buyer: Buyer,
): Promise<CouponRejection | null> {
  const eligibility = parseEligibility(coupon.eligibility);
  if (eligibility === null) return "eligibility_unreadable";
  if (eligibility.kind === "everyone") return null;

  let conditions: SegmentConditions;
  if (eligibility.kind === "conditions") {
    conditions = eligibility.conditions;
  } else {
    // A saved segment of Campaigns, by its id. A segment that was deleted (or
    // whose conditions no longer parse) leaves the coupon with nobody: it
    // fails closed, and the dashboard warns the team about the coupon.
    const { data, error } = await buyer.db
      .from("campaign_segments")
      .select("id, conditions")
      .eq("id", eligibility.segmentId)
      .maybeSingle();
    if (error) {
      console.error("[judgeCoupon] segment read failed", error.message);
      return "could_not_check";
    }
    if (!data) return "eligibility_unreadable";
    const parsed = segmentConditionsSchema.safeParse(
      (data as { conditions?: unknown }).conditions,
    );
    if (!parsed.success) return "eligibility_unreadable";
    conditions = normalizeSegmentConditions(parsed.data);
  }

  // Everything below is about her. No address, no person to judge.
  if (buyer.email === null) return "not_eligible";
  // Never a booking id: the booking being paid is a draft or pending one,
  // which her history never counts, and an id that came from the caller could
  // only be used to make a returning client look new (see `JudgeInput`).
  const loaded = await buyer.loadFacts(buyer.email, { excludeBookingId: null });
  if (loaded === "failed") return "could_not_check";

  if (segmentKindOf(conditions) === "list") {
    // A hand-made list is only the people picked, whatever they meet: she is
    // on it or she is not. The ids are compared in lower case, as Postgres
    // prints them.
    const picked = (conditions.manualIds ?? []).map((id) => id.toLowerCase());
    return loaded.contactId !== null &&
      picked.includes(loaded.contactId.toLowerCase())
      ? null
      : "not_eligible";
  }
  // A condition on the language needs a language to compare: `toLocale` reads
  // a missing one as English, so a stranger with no contact (or a contact that
  // never chose) would pass a coupon that asks for English.
  if (conditions.language !== "any" && !loaded.facts.language) {
    return "not_eligible";
  }
  // `conditionsMatch` reads an audience; a coupon's conditions are its
  // conditions half, with no people picked.
  const audience: CampaignAudience = { ...conditions, manualIds: [] };
  if (conditionsMatch(loaded.facts, audience, buyer.now)) return null;
  // The newsletter is ALL she lacks: the same person, subscribed, would pass.
  // That one is told apart (and told to her), because she can meet it on the
  // spot with the "news and offers" box of the booking form. Any other
  // condition unmet, with or without this one, stays `not_eligible`.
  const subscribed = { ...loaded.facts, newsletter: true };
  return audience.newsletter === true &&
    !loaded.facts.newsletter &&
    conditionsMatch(subscribed, audience, buyer.now)
    ? "needs_newsletter"
    : "not_eligible";
}

type UseRow = {
  booking_id: string;
  email: string;
  /** The embedded booking: one object, or null if it cannot be seen. */
  bookings: { status: string | null } | { status: string | null }[] | null;
};

/**
 * The coupon's uses that still count: a use counts while its booking is not
 * `cancelled` (the same predicate as `reserve_coupon`, so the dashboard, this
 * and the lock agree), leaving out the buyer's own booking. A use whose
 * booking cannot be seen counts: the doubt goes against the coupon.
 */
async function readLiveUses(
  db: Db,
  couponId: string,
  email: string | null,
  exceptBookingId: string | null,
): Promise<UseRow[]> {
  const rows = await readAllPages<UseRow>(
    "[judgeCoupon] redemptions",
    (from, to) =>
      email === null
        ? db
            .from("coupon_redemptions")
            .select("booking_id, email, bookings(status)")
            .eq("coupon_id", couponId)
            .order("id", { ascending: true })
            .range(from, to)
        : db
            .from("coupon_redemptions")
            .select("booking_id, email, bookings(status)")
            .eq("coupon_id", couponId)
            .eq("email", email)
            .order("id", { ascending: true })
            .range(from, to),
  );
  return rows.filter((row) => {
    if (row.booking_id === exceptBookingId) return false;
    const booking = Array.isArray(row.bookings)
      ? row.bookings[0]
      : row.bookings;
    return booking?.status !== "cancelled";
  });
}

/**
 * `exhausted` / `client_limit` / null. Best effort: no lock here, and
 * `reserve_coupon` decides again. A limit that is not a whole number is a row
 * nobody should have written (the table's CHECKs forbid it) and refuses the
 * coupon rather than guessing a limit. Without an address the per-client limit
 * cannot be judged: the checkout always has one, and the lock repeats it.
 */
async function judgeUsage(
  db: Db,
  coupon: CouponRow,
  buyer: { email: string | null; bookingId: string | null },
): Promise<CouponRejection | null> {
  const total = coupon.max_redemptions;
  const perClient = coupon.max_per_client;
  if (total !== null && !(Number.isSafeInteger(total) && total > 0)) {
    return "could_not_check";
  }
  if (!(Number.isSafeInteger(perClient) && perClient >= 1)) {
    return "could_not_check";
  }

  if (total !== null) {
    // One read serves both counts: every live use of the coupon, of which
    // hers are the ones under her address.
    const uses = await readLiveUses(db, coupon.id, null, buyer.bookingId);
    if (uses.length >= total) return "exhausted";
    if (
      buyer.email !== null &&
      uses.filter((use) => use.email === buyer.email).length >= perClient
    ) {
      return "client_limit";
    }
    return null;
  }

  if (buyer.email === null) return null;
  const hers = await readLiveUses(db, coupon.id, buyer.email, buyer.bookingId);
  return hers.length >= perClient ? "client_limit" : null;
}
