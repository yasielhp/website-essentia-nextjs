import { z } from "zod";
import { getAdminClient } from "@/lib/insforge-admin";
import { createRateLimiter } from "@/lib/campaigns/rate-limit";
import { holdsClaim } from "@/lib/bookings/draft-claim";
import type { Visitor } from "@/lib/bookings/visitor";
import { DEFAULT_PAYMENT_SETTINGS } from "@/lib/payments/amounts";
import { paymentSettingsSchema } from "@/lib/schemas";
import { normalizeEmail } from "@/utils/contact";
import { eurosToCents, type ChargeSource } from "./rules";
import {
  judgeCoupon,
  toPublicVerdict,
  type JudgeDeps,
  type JudgeInput,
} from "./validate";
import type {
  CouponVerdict,
  PublicCouponReason,
  PublicCouponVerdict,
} from "./types";

/**
 * "Does this coupon work for me?", asked by the payment step of the public
 * booking form: what the browser calls `previewCoupon` (the thin door is
 * `app/actions/coupon-preview.ts`). SERVER ONLY, and deliberately not a
 * `"use server"` module, for the same reason as `save-booking-consents.ts`:
 * the deadline and the stand-ins below must be reachable by a test and never
 * by the browser, and every argument of an action comes from the browser.
 *
 * It only READS. It writes nothing, calls no database function and records no
 * use of the coupon: the use is reserved when the checkout opens
 * (`reserve_coupon`), and this answer is a courtesy that the last step and the
 * checkout judge again. So what it says can never cost the centre money, only
 * show the client a number the later steps may refuse. That is enforced, not
 * just meant: every read of the call goes through `readOnlyDatabase`, a facade
 * that exposes `select` and nothing else, so a write added anywhere in the
 * call tree (here, in the judge, in the loader of her history) throws instead
 * of running.
 *
 * Public on purpose, like the form: a guest has no session. What bounds it:
 *  - the input is a strict object: a key the step does not send (a price, an
 *    amount, a coupon id) refuses the whole call as `invalid_request`;
 *  - two brakes per CALLER, never per address (see `createPreviewBrakes`): how
 *    many checks, and how many DIFFERENT addresses they are for;
 *  - the answer is what `toPublicVerdict` says (the one place that decides
 *    what leaves the server about a verdict) or one of a few public reasons.
 *    Never the coupon's name, id, conditions or limits, never the team's
 *    internal reason, never the judge's objects.
 *
 * The booking id. A client who comes back from the bank to a booking that
 * already holds her coupon's use must not be told the coupon is spent because
 * of that very use: the judge leaves the booking's own redemption out of the
 * usage counts when it is given the booking (`JudgeInput.bookingId`, for the
 * counts only, never for her history). So the step may send the booking it
 * is paying, and the server honours it ONLY when all of these hold, each one
 * read from the server and none from the request:
 *  - this browser holds the claim on it (`holdsClaim`, the signed cookie the
 *    checkout asks for too): knowing an id proves nothing;
 *  - the booking exists, is a `draft` or `pending` one, and has taken no
 *    money (`payment_status` pending, failed or empty): a confirmed or paid
 *    booking is not "being paid" any more;
 *  - its address is the request's: a use under one address is never forgiven
 *    to another.
 * Otherwise the id is IGNORED, silently and as if it had not been sent: it
 * never changes the answer into an error, so it tells a stranger nothing about
 * which ids exist or whose they are, and it can only ever widen the usage
 * counts to the benefit of the person who already holds that very use.
 *
 * Time. Next runs a page's server actions one at a time, so a slow check would
 * hold up the calendar's availability and the confirmation behind it. The
 * limit is therefore kept HERE, on the server (`deadlineMs`, 3 s): when it is
 * up the action answers `could_not_check` and the client pays the normal
 * price. The clock is looked at ONCE, before the judge starts: a read that was
 * already running at the deadline (the judge's own reads included) may finish
 * after the answer has gone. That costs nothing, because it only reads: it
 * writes nothing and answers to nobody, so no `after()` keeps it alive.
 *
 * Timing channel, accepted. A code that does not exist costs one read; a
 * coupon that exists and fails a personal condition costs several more (her
 * history, the redemptions), so the time an answer takes could tell the two
 * apart. The judge's own public answers already differ between them ("not
 * valid" against "not available for this booking", design section 5), so this
 * adds very little to what is said outright. Padding every answer to one
 * duration would spend part of a 3 s budget that the queue cannot spare, and
 * the judge is not ours to change. The real mitigation is the brakes. What
 * does matter most is that two different PERSONAL conditions, which must not
 * be told apart, give answers that are identical in content.
 *
 * Everything fails closed and nothing throws: whatever cannot be read or does
 * not add up is `could_not_check`, which the step shows as "we could not
 * check it" and lets her pay the normal price.
 */

/** How long a check may occupy the page's action queue. */
export const COUPON_PREVIEW_DEADLINE_MS = 3000;

const TEN_MINUTES = 10 * 60_000;

/**
 * The first brake: 20 checks in ten minutes per caller. Typing a code and
 * pressing Apply a few times, changing the treatment, trying a second code:
 * a real visit is a handful.
 */
export const COUPON_PREVIEW_LIMIT = { max: 20, windowMs: TEN_MINUTES } as const;

/**
 * The second brake: at most 5 DIFFERENT addresses per caller in ten minutes.
 * A real visitor has one address, or two when she corrects a typo or books for
 * somebody else; somebody running a list of other people's addresses through
 * the form (to learn who is a client, which "new client only" coupons tell
 * apart) trips it on the sixth. Repeating an address already counted is free.
 */
export const COUPON_PREVIEW_ADDRESS_LIMIT = {
  max: 5,
  windowMs: TEN_MINUTES,
} as const;

/** How many callers the second brake remembers before it forgets the oldest. */
const MAX_CALLERS_REMEMBERED = 5000;

/**
 * The longest code the schema lets through. A real code is at most 32
 * characters (`COUPON_CODE_PATTERN`), but the field has no minimum and a
 * generous maximum on purpose: an empty box, or a pasted sentence, must come
 * back from the judge as "not valid" and not as a broken request, and only a
 * payload nobody types is refused outright.
 */
export const COUPON_PREVIEW_CODE_MAX = 200;

/**
 * What the step sends. Strict: any other key refuses the whole call. The code
 * is any string (the judge normalises it); the treatment is the one on screen;
 * the address is the one already typed in the form (it is what "new client",
 * "subscribed" and the per-client limit are judged on). `bookingId` is the
 * booking this browser is paying, when it has one; it is optional (null is
 * accepted too, as the form's own draft id is) and honoured only under the
 * conditions in the header, never trusted.
 */
export const previewCouponSchema = z.strictObject({
  code: z.string().max(COUPON_PREVIEW_CODE_MAX),
  serviceId: z.string().trim().min(1).max(64),
  tierId: z.guid(),
  email: z.email().max(254),
  bookingId: z.guid().nullish(),
});
export type PreviewCouponInput = z.input<typeof previewCouponSchema>;

/**
 * What the browser hears when it is no. The five of `PublicCouponReason`
 * (`invalid`, `not_for_treatment`, `not_for_booking`, `needs_newsletter`,
 * `could_not_check`) plus
 * two that only this action can say: `rate_limited` (too many checks, or for
 * too many addresses, from one caller) and `invalid_request` (not what the
 * step sends).
 */
export type PreviewCouponReason =
  PublicCouponReason | "rate_limited" | "invalid_request";

type PublicOk = Extract<PublicCouponVerdict, { ok: true }>;

/**
 * What the judge's public verdict says (`PublicCouponVerdict`: code, the kind
 * and value of the discount, the list price, the charge, what each discount
 * took off, the source and `couponBeaten`), with the one narrowing this action
 * guarantees: `source` is `coupon` or `online`, never `none`. A coupon that
 * changed nothing is not an answer, it is `could_not_check`.
 */
export type PreviewCouponOk = Omit<PublicOk, "source"> & {
  source: Exclude<ChargeSource, "none">;
};

export type PreviewCouponResult =
  PreviewCouponOk | { ok: false; reason: PreviewCouponReason };

/** "Something did not add up or did not answer": the answer that costs her only the discount. */
const couldNotCheck = (): PreviewCouponResult => ({
  ok: false,
  reason: "could_not_check",
});

const PUBLIC_REASONS: ReadonlySet<string> = new Set<PublicCouponReason>([
  "invalid",
  "not_for_treatment",
  "not_for_booking",
  "needs_newsletter",
  "could_not_check",
]);

type Db = ReturnType<typeof getAdminClient>["database"];

/**
 * The database as THIS call may use it: `from(table).select(...)` and
 * nothing else. The facade has no other member, so `insert`, `update`,
 * `upsert`, `delete`, `rpc` or anything not named here throws the moment it
 * is touched, and the call tree below (the tier, the settings, the booking,
 * the judge, the loader of her history) cannot write even by mistake. What
 * `select` returns is the real query builder, which has filters and no
 * writes. `then` answers `undefined` so that handing the facade to something
 * that awaits it does not hang.
 */
export function readOnlyDatabase(db: Db): Db {
  const refuse = (what: string): never => {
    throw new Error(`previewCoupon is read-only: ${what} is not available`);
  };
  const table = (name: string) => {
    const real = db.from(name);
    return new Proxy(
      { select: real.select.bind(real) },
      {
        get(target, prop) {
          if (prop === "select") return target.select;
          if (prop === "then" || typeof prop === "symbol") return undefined;
          return refuse(`${name}.${prop}`);
        },
      },
    );
  };
  return new Proxy(
    { from: (name: string) => table(name) },
    {
      get(target, prop) {
        if (prop === "from") return target.from;
        if (prop === "then" || typeof prop === "symbol") return undefined;
        return refuse(String(prop));
      },
    },
  ) as unknown as Db;
}

/**
 * The caller's key for the brakes. A public address is the person; an IPv6 one
 * is a whole /64 (what a household or a phone line is handed, and what one
 * machine can rotate through at will), so the key is its first 64 bits.
 * IPv4-mapped IPv6 (`::ffff:203.0.113.7`) is the IPv4 address. Missing or
 * malformed is `null`, which means NO limit: the same as the other public
 * actions (`allowed()` of the booking steps), which have nobody to count when
 * there is no proxy in front (local development) or the header is not an
 * address (`clientIp` drops those).
 */
export function callerKey(ip: string | null | undefined): string | null {
  if (typeof ip !== "string") return null;
  const text = ip.trim();
  if (!text) return null;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(text);
  const candidate = mapped ? mapped[1]! : text;
  if (!candidate.includes(":")) return ipv4Key(candidate);

  // IPv6: eight groups of up to four hex digits, `::` standing for the zeros
  // in between, and an IPv4 tail standing for the last two groups.
  let address = candidate;
  const tail = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(address);
  if (tail) {
    const quad = ipv4Key(tail[1]!)?.split(".").map(Number);
    if (!quad) return null;
    const hex = (hi: number, lo: number) => ((hi << 8) | lo).toString(16);
    address =
      address.slice(0, -tail[1]!.length) +
      `${hex(quad[0]!, quad[1]!)}:${hex(quad[2]!, quad[3]!)}`;
  }
  const halves = address.split("::");
  if (halves.length > 2) return null;
  const parts = (side: string) => (side === "" ? [] : side.split(":"));
  const head = parts(halves[0]!);
  const rest = halves.length === 2 ? parts(halves[1]!) : [];
  let groups: string[];
  if (halves.length === 2) {
    if (head.length + rest.length > 7) return null;
    groups = [
      ...head,
      ...Array<string>(8 - head.length - rest.length).fill("0"),
      ...rest,
    ];
  } else {
    groups = head;
  }
  if (groups.length !== 8) return null;
  if (!groups.every((group) => /^[0-9a-f]{1,4}$/i.test(group))) return null;
  return `v6:${groups
    .slice(0, 4)
    .map((group) => parseInt(group, 16).toString(16))
    .join(":")}`;
}

function ipv4Key(text: string): string | null {
  const parts = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (!parts) return null;
  const octets = parts.slice(1).map(Number);
  return octets.every((octet) => octet <= 255) ? octets.join(".") : null;
}

/**
 * How many DIFFERENT addresses each caller has asked about in the last
 * `windowMs`, and no more than `max`. An address counts from its last use, so
 * the set is exactly "the addresses used in the window". The addresses are
 * kept as the text the schema let through (normalised, at most 254
 * characters), only in the memory of the instance and only for the window, and
 * the callers remembered are bounded (`maxCallers`: past it, those with
 * nothing left in the window go first and then the one seen first, who simply
 * starts over with a fresh budget).
 */
function createDistinctLimiter(options: {
  max: number;
  windowMs: number;
  maxCallers?: number;
  now?: () => number;
}) {
  const { max, windowMs } = options;
  const maxCallers = options.maxCallers ?? MAX_CALLERS_REMEMBERED;
  const now = options.now ?? Date.now;
  // caller -> (address -> when it was last used). Entries are never
  // removed in place: an expired one is left out of the copy that replaces it,
  // so there is no point where a half-pruned set can be read.
  let seen = new Map<string, Map<string, number>>();

  const stillCounted = (mine: Map<string, number>, at: number) =>
    new Map([...mine].filter(([, last]) => at - last < windowMs));

  return {
    take(caller: string, address: string): boolean {
      const at = now();

      const known = seen.get(caller);
      if (known) {
        const mine = stillCounted(known, at);
        const counted = mine.has(address);
        // A new address over the limit is refused; one already counted, or
        // one that still fits, is recorded (and an old one renewed).
        const allowed = counted || mine.size < max;
        if (allowed) mine.set(address, at);
        seen.set(caller, mine);
        return allowed;
      }

      if (seen.size >= maxCallers) {
        // Full: first let go of whoever has nothing left in the window, and
        // if that is not enough, of the caller seen first (who simply starts
        // over with a fresh budget).
        seen = new Map(
          [...seen]
            .map(([key, mine]) => [key, stillCounted(mine, at)] as const)
            .filter(([, mine]) => mine.size > 0),
        );
        if (seen.size >= maxCallers) seen = new Map([...seen].slice(1));
      }
      seen.set(caller, new Map([[address, at]]));
      return true;
    },
    size: () => seen.size,
  };
}

/**
 * The two brakes of the action, both per CALLER (`callerKey`) and never per
 * address as the key: a stranger must not be able to spend a client's checks.
 * They live in the memory of the instance (a warm serverless instance has its
 * own, and one can be recycled at any time), so they slow a loop down and
 * guarantee nothing; a real limit would need a shared store.
 *
 * `allow` is true when the call may go on. The first brake is spent first, so
 * a call refused by the second still counts against the first (a probe burns
 * its budget), and a call the first refuses records nothing in the second.
 */
export type PreviewBrakes = {
  allow: (caller: string, email: string) => boolean;
  /** How many callers the second brake remembers (for tests). */
  size: () => number;
};

export function createPreviewBrakes(
  options: { now?: () => number; maxCallers?: number } = {},
): PreviewBrakes {
  const checks = createRateLimiter({
    ...COUPON_PREVIEW_LIMIT,
    now: options.now,
  });
  const addresses = createDistinctLimiter({
    ...COUPON_PREVIEW_ADDRESS_LIMIT,
    now: options.now,
    maxCallers: options.maxCallers,
  });
  return {
    allow: (caller, email) =>
      checks.take(caller) &&
      addresses.take(caller, normalizeEmail(email) ?? email),
    size: () => addresses.size(),
  };
}

const sharedBrakes = createPreviewBrakes();

/**
 * What a test may stand in for. Every argument of the action itself comes from
 * the browser, so none of this is reachable from there: the door passes the
 * visitor and nothing else.
 */
export type PreviewDeps = {
  /**
   * Who is calling: her address decides the brakes (and none without one),
   * her claims decide whether a booking id is honoured.
   */
  visitor?: Visitor;
  /** Fresh ones in tests; the instance's own otherwise. */
  brakes?: PreviewBrakes;
  deadlineMs?: number;
  /** The database for every read, behind `readOnlyDatabase`. */
  db?: Db;
  /** The judge's own stand-in for the buyer's history (see `validate.ts`). */
  loadFacts?: JudgeDeps["loadFacts"];
  judge?: (input: JudgeInput, deps: JudgeDeps) => Promise<CouponVerdict>;
  now?: Date;
};

type TierRead =
  | { kind: "ok"; priceEur: number }
  /** Not a treatment this step may price: say nothing about the coupon. */
  | { kind: "not_priceable" }
  | { kind: "failed" };

/**
 * The treatment, read the way the checkout reads it: the session type must
 * belong to the service on screen, be on sale, and have a price (the web one,
 * else the centre's). A string price is possible (`numeric`), so it goes
 * through `Number`, never straight to cents.
 *
 * How strict, on purpose. It is stricter than the checkout on `active` (the
 * checkout prices the booking's own session type and never asks), and looser
 * than the booking form's `readChoice` on the list of bookable services and
 * the service's own switch: a price preview does not need them, and the last
 * step enforces the rest, so a treatment this step prices that the form would
 * refuse is refused there.
 */
async function readTier(
  db: Db,
  input: { serviceId: string; tierId: string },
): Promise<TierRead> {
  const { data, error } = await db
    .from("service_tiers")
    .select("id, service_id, price_eur, price_center_eur, active")
    .eq("id", input.tierId)
    .maybeSingle();
  if (error) {
    console.error("[previewCoupon] tier read failed", error.message);
    return { kind: "failed" };
  }
  const tier = data as {
    service_id: string | null;
    price_eur: number | string | null;
    price_center_eur: number | string | null;
    active: boolean | null;
  } | null;
  // A treatment this step cannot price (gone, another service's, switched off,
  // no price) is "could not check", NOT "not valid": that says nothing about
  // the coupon, and the answer must not depend on the code, or a stranger
  // could learn from it which session types exist. The booking itself is
  // refused later, by the last step, for the same reasons.
  if (!tier || tier.service_id !== input.serviceId || tier.active !== true) {
    return { kind: "not_priceable" };
  }
  const priceEur = Number(tier.price_eur ?? tier.price_center_eur ?? 0);
  if (!Number.isFinite(priceEur) || priceEur <= 0) {
    return { kind: "not_priceable" };
  }
  return { kind: "ok", priceEur };
}

/**
 * The online discount, in percent, as `readPaymentSettings` reads it (the
 * checkout's own reader): the `payments` row of `app_settings`, and no
 * discount at all when it is missing, malformed or cannot be read, so a failed
 * read never shows a price lower than the centre set. It is read here, through
 * the same read-only facade as everything else, so no read of this call goes
 * around it. The rule is the one of `app/lib/settings/app-settings.ts`
 * (`DEFAULT_PAYMENT_SETTINGS`, `paymentSettingsSchema`): change one, change
 * the other. Exported for the two other places that judge a coupon for a
 * booking (`booking-judge.ts`: the last step of the form and `setBookingCoupon`),
 * so the rule is written once.
 */
export async function readOnlineDiscountPercent(db: Db): Promise<number> {
  try {
    const { data, error } = await db
      .from("app_settings")
      .select("value")
      .eq("key", "payments")
      .maybeSingle();
    if (error) {
      console.error("[previewCoupon] payments unreadable", error.message);
      return DEFAULT_PAYMENT_SETTINGS.fullPaymentDiscountPercent;
    }
    const parsed = paymentSettingsSchema.safeParse(
      (data as { value: unknown } | null)?.value,
    );
    return (parsed.success ? parsed.data : DEFAULT_PAYMENT_SETTINGS)
      .fullPaymentDiscountPercent;
  } catch (error) {
    console.error(
      "[previewCoupon] payments unreadable",
      error instanceof Error ? error.message : "unknown",
    );
    return DEFAULT_PAYMENT_SETTINGS.fullPaymentDiscountPercent;
  }
}

/**
 * The booking id the judge may be given, or null. See "The booking id" in the
 * header for why each condition is there. Everything that does not hold, and
 * every read that fails, is null: the id is ignored, never an error.
 */
async function ownReservedBooking(
  db: Db,
  input: { bookingId?: string | null; email: string },
  claims: string | null | undefined,
): Promise<string | null> {
  const id = input.bookingId?.toLowerCase();
  // No claim, no read: a stranger's id costs the database nothing.
  if (!id || !holdsClaim(claims, id)) return null;
  try {
    const { data, error } = await db
      .from("bookings")
      .select("id, status, payment_status, email")
      .eq("id", id)
      .maybeSingle();
    if (error || !data) return null;
    const row = data as {
      status: string | null;
      payment_status: string | null;
      email: string | null;
    };
    if (row.status !== "draft" && row.status !== "pending") return null;
    const paid = row.payment_status ?? null;
    if (paid !== null && paid !== "pending" && paid !== "failed") return null;
    const hers = normalizeEmail(row.email);
    return hers !== null && hers === normalizeEmail(input.email) ? id : null;
  } catch {
    return null;
  }
}

/** Whether the figures say what the step may show and the checkout may charge. */
function isPayable(
  shown: PublicOk,
  listCents: number,
): shown is PreviewCouponOk {
  const { chargeCents, couponDiscountCents, onlineDiscountCents } = shown;
  const whole = [chargeCents, couponDiscountCents, onlineDiscountCents].every(
    (cents) => Number.isSafeInteger(cents) && cents >= 0,
  );
  // The bank takes nothing at 0, and the three parts must be the list price
  // THIS call read (the public verdict derives its own from the parts).
  if (!whole || chargeCents <= 0 || shown.listCents !== listCents) return false;
  if (shown.source === "coupon") {
    return (
      couponDiscountCents > 0 &&
      onlineDiscountCents === 0 &&
      shown.couponBeaten === false
    );
  }
  // The online discount may only be the answer when the coupon applied and
  // lost. "none" (the coupon changed nothing) and anything unknown fall to the
  // refusal below.
  if (shown.source === "online") {
    return (
      onlineDiscountCents > 0 &&
      couponDiscountCents === 0 &&
      shown.couponBeaten === true
    );
  }
  return false;
}

/**
 * The judge's verdict as the browser may hear it: `toPublicVerdict` decides
 * what leaves (explicit fields only), and the checks above decide whether it
 * may leave at all.
 */
function project(
  verdict: CouponVerdict,
  listCents: number,
): PreviewCouponResult {
  const shown = toPublicVerdict(verdict);
  if (!shown.ok) {
    // `reason` is already the short list; it is checked again so a value this
    // code does not know is the least it can say, never a leak.
    return PUBLIC_REASONS.has(shown.reason)
      ? { ok: false, reason: shown.reason }
      : couldNotCheck();
  }
  return isPayable(shown, listCents) ? shown : couldNotCheck();
}

const TIMED_OUT = Symbol("timed out");

/**
 * The work of one check, after the input and the brakes. It never rejects (the
 * caller races it against the clock and nothing may be left unhandled). It
 * looks at `expired` once, before the judge, so a check that has already
 * answered "could not check" does not start the heaviest part; reads already
 * running at the deadline finish by themselves.
 */
async function check(
  input: z.output<typeof previewCouponSchema>,
  deps: PreviewDeps,
  expired: () => boolean,
): Promise<PreviewCouponResult> {
  try {
    const db = readOnlyDatabase(deps.db ?? getAdminClient().database);

    const [tier, online, bookingId] = await Promise.all([
      readTier(db, input),
      readOnlineDiscountPercent(db),
      ownReservedBooking(db, input, deps.visitor?.claims),
    ]);
    if (tier.kind !== "ok") return couldNotCheck();
    const listCents = eurosToCents(tier.priceEur);
    if (!Number.isSafeInteger(listCents) || listCents <= 0) {
      return couldNotCheck();
    }
    if (expired()) return couldNotCheck();

    const judgeInput: JudgeInput = {
      code: input.code,
      serviceId: input.serviceId,
      tierId: input.tierId,
      listCents,
      onlineDiscountPercent: online,
      email: input.email,
      now: deps.now,
    };
    // Only a booking that passed `ownReservedBooking` gets here; otherwise the
    // key is not there at all.
    if (bookingId) judgeInput.bookingId = bookingId;

    const verdict = await (deps.judge ?? judgeCoupon)(judgeInput, {
      db,
      loadFacts: deps.loadFacts,
    });
    return project(verdict, listCents);
  } catch (error) {
    // Never the exception itself in the answer: it may name a table or a
    // column. The log has the message and nothing of the visitor's input.
    console.error(
      "[previewCoupon] unexpected failure",
      error instanceof Error ? error.message : "unknown",
    );
    return couldNotCheck();
  }
}

/**
 * The check, in order: the input, the brakes, then the work against the
 * deadline. Never throws.
 */
export async function previewCouponCore(
  raw: unknown,
  deps: PreviewDeps = {},
): Promise<PreviewCouponResult> {
  try {
    const parsed = previewCouponSchema.safeParse(raw);
    if (!parsed.success) return { ok: false, reason: "invalid_request" };

    // The brakes are per caller. Without an address there is nobody to count.
    const caller = callerKey(deps.visitor?.ip);
    if (
      caller &&
      !(deps.brakes ?? sharedBrakes).allow(caller, parsed.data.email)
    ) {
      return { ok: false, reason: "rate_limited" };
    }

    let expired = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const over = new Promise<typeof TIMED_OUT>((resolve) => {
      timer = setTimeout(() => {
        expired = true;
        resolve(TIMED_OUT);
      }, deps.deadlineMs ?? COUPON_PREVIEW_DEADLINE_MS);
    });
    try {
      const answer = await Promise.race([
        check(parsed.data, deps, () => expired),
        over,
      ]);
      if (answer === TIMED_OUT) {
        // One line, with no code, address or treatment.
        console.error("[previewCoupon] ran out of time; answered without it");
        return couldNotCheck();
      }
      return answer;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return couldNotCheck();
  }
}
