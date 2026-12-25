import { z } from "zod";
import { getAdminClient } from "@/lib/insforge-admin";
import { bookableServices } from "@/data/services-data";
import {
  createRateLimiter,
  type RateLimiter,
} from "@/lib/campaigns/rate-limit";
import { callerKey } from "@/lib/coupons/preview";
import { normalizeCouponCode } from "@/lib/coupons/rules";
import { holdsMoney } from "@/lib/payments/checkout-order";
import { readServiceState } from "@/lib/services/read-state";
import { isOffered } from "@/lib/services/state";
import { ownNotesOf } from "./booking-notes";
import { sessionStartsAt } from "./cancellation-window";
import type { ResumedBooking, ResumeResult } from "./resume-link";
import { RESUME_TOKEN_MAX_LENGTH, verifyResumeToken } from "./resume-token";
import type { Visitor } from "./visitor";
import { announcedMinutes } from "@/lib/session-types/announced";

/**
 * The link of the «payment not completed» email, answered: what the browser
 * calls `resumeBooking` (the thin door is `app/actions/booking-resume.ts`).
 * SERVER ONLY, and deliberately not a `"use server"` module: the deadline and
 * the stand-ins below must be reachable by a test and never by the browser.
 *
 * WHAT IT DOES. Checks the token (`verifyResumeToken`: signed here for that
 * booking, not past its 72 hours) and reads that booking with the service key.
 * It answers ONLY for a booking that was released because its payment never
 * arrived: `cancelled`, made on the website (`created_by_role` client or
 * anonymous), its payment `pending` or `failed`, and no money ever held
 * (`holdsMoney`). Then it hands back what the form needs to rebuild itself,
 * and nothing else: the service, the session type with the prices the form
 * shows, the professional, the day and hour, her name, address, phone and
 * notes, and the coupon's CODE when the booking carried one.
 *
 * WHAT IT DOES NOT. It writes nothing: the form writes a NEW booking at its
 * last step, through the same action as any other (`confirmPublicBooking`),
 * which judges the hour, the price and the coupon again. Anything else (a bad
 * or expired token, a booking that is paid, confirmed, still waiting, made at
 * the desk, gone, a session type switched off, a service that can no longer be
 * booked from the website) is `{ ok: false }`, the one answer that says
 * nothing about whether a booking exists.
 *
 * Public on purpose (the link is opened by a guest): a strict input (one key),
 * one brake per CALLER, and a deadline of its own, because Next runs a page's
 * actions one at a time and a slow read would hold the calendar up behind it.
 * Reads only, so a call that runs out of time is simply `{ ok: false }`.
 * It never throws.
 */

/** How long a call may occupy the page's action queue. */
export const RESUME_DEADLINE_MS = 3000;
/** 20 calls in ten minutes per caller: a link is opened once or twice. */
export const RESUME_LIMIT = { max: 20, windowMs: 10 * 60_000 } as const;

/** What the form sends: the token of the link, and nothing else. */
export const resumeSchema = z.strictObject({
  token: z.string().min(1).max(RESUME_TOKEN_MAX_LENGTH),
});

type Db = ReturnType<typeof getAdminClient>["database"];

export type ResumeDeps = {
  /** Her address decides the brake. */
  visitor?: Visitor;
  db?: Db;
  /** A fresh one in tests; the instance's own otherwise. */
  brake?: RateLimiter;
  deadlineMs?: number;
  /** The clock of the token's expiry and of "the hour has passed". */
  now?: () => Date;
};

const sharedBrake = createRateLimiter(RESUME_LIMIT);

const NO: ResumeResult = { ok: false };

/** The payment states that hold no money. */
const UNPAID = ["pending", "failed"];
/** Who makes a booking on the website. */
const WEB_ROLES = ["client", "anonymous"];

type BookingRow = {
  status: string | null;
  payment_status: string | null;
  amount_paid_eur: number | string | null;
  created_by_role: string | null;
  service_id: string | null;
  tier_id: string | null;
  staff_id: string | null;
  date: string | null;
  time: string | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
};

type TierRow = {
  id: string;
  service_id: string | null;
  label: string | null;
  duration_minutes: number | null;
  announced_minutes?: number | null;
  price_eur: number | string | null;
  price_center_eur: number | string | null;
  active: boolean | null;
  bookable?: boolean | null;
};

/** Released because its payment never arrived, and never held money. */
export function isResumable(row: BookingRow): boolean {
  return (
    row.status === "cancelled" &&
    WEB_ROLES.includes(row.created_by_role ?? "") &&
    UNPAID.includes(row.payment_status ?? "") &&
    !holdsMoney(row)
  );
}

const amount = (value: number | string | null): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/**
 * The coupon the booking carried, as its code; null when none or unreadable.
 * In a read of its own, as the checkout reads it, so a database without the
 * column (or a coupon that cannot be read) costs her the code and nothing
 * else: she can type it again, and the payment step judges it either way.
 */
async function couponCodeOf(db: Db, bookingId: string): Promise<string | null> {
  try {
    const { data, error } = await db
      .from("bookings")
      .select("coupon_id")
      .eq("id", bookingId)
      .maybeSingle();
    if (error) {
      console.error("[resumeBooking] the coupon could not be read");
      return null;
    }
    const couponId = (data as { coupon_id: string | null } | null)?.coupon_id;
    if (!couponId) return null;
    const { data: coupon } = await db
      .from("coupons")
      .select("code")
      .eq("id", couponId)
      .maybeSingle();
    return normalizeCouponCode((coupon as { code?: unknown } | null)?.code);
  } catch {
    return null;
  }
}

/** The professional's name as the form shows it; null when unreadable. */
async function staffNameOf(
  db: Db,
  staffId: string | null,
): Promise<string | null> {
  if (!staffId) return null;
  try {
    const { data } = await db
      .from("profiles")
      .select("full_name, first_name, last_name")
      .eq("id", staffId)
      .maybeSingle();
    const person = data as {
      full_name: string | null;
      first_name: string | null;
      last_name: string | null;
    } | null;
    if (!person) return null;
    const name =
      person.full_name?.trim() ||
      [person.first_name, person.last_name].filter(Boolean).join(" ").trim();
    return name || null;
  } catch {
    return null;
  }
}

async function work(
  db: Db,
  bookingId: string,
  now: Date,
): Promise<ResumeResult> {
  try {
    const { data, error } = await db
      .from("bookings")
      .select(
        "status, payment_status, amount_paid_eur, created_by_role, service_id, tier_id, staff_id, date, time, first_name, last_name, email, phone, notes",
      )
      .eq("id", bookingId)
      .maybeSingle();
    if (error) {
      console.error("[resumeBooking] the booking could not be read");
      return NO;
    }
    const row = data as BookingRow | null;
    if (!row || !isResumable(row)) return NO;

    // A service the form still offers, and a session type that is on sale.
    const serviceId = row.service_id ?? "";
    if (!bookableServices.some((s) => s.id === serviceId)) return NO;
    // "Still offers" is the service's two switches in Settings, read here and
    // not taken from what the site has kept: one that is not bookable, or not
    // on the website, is not brought back to the step that pays (the last
    // step would refuse it anyway). A read that fails resumes nothing.
    const service = await readServiceState(db, serviceId);
    if (!service || service === "failed" || !isOffered(service)) return NO;
    if (!row.tier_id) return NO;
    const { data: tierData, error: tierError } = await db
      .from("service_tiers")
      .select(
        "id, service_id, label, duration_minutes, announced_minutes, price_eur, price_center_eur, active, bookable",
      )
      .eq("id", row.tier_id)
      .maybeSingle();
    if (tierError) return NO;
    const tier = tierData as TierRow | null;
    if (!tier || tier.active !== true || tier.bookable === false) return NO;
    if ((tier.service_id ?? serviceId) !== serviceId) return NO;

    const date = (row.date ?? "").slice(0, 10);
    const time = (row.time ?? "").slice(0, 5);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return NO;
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return NO;
    const startsAt = sessionStartsAt(date, time);

    const [couponCode, staffName] = await Promise.all([
      couponCodeOf(db, bookingId),
      staffNameOf(db, row.staff_id),
    ]);

    const booking: ResumedBooking = {
      serviceId,
      tierId: tier.id,
      tierLabel: tier.label ?? null,
      duration:
        tier.duration_minutes != null ? `${tier.duration_minutes} min` : null,
      // Only when the session type advertises a length of its own.
      ...(announcedMinutes(tier) !== tier.duration_minutes
        ? { shownDuration: `${announcedMinutes(tier)} min` }
        : {}),
      // As the session-type step hands them to the form.
      price: amount(tier.price_center_eur) ?? amount(tier.price_eur),
      priceOnline: amount(tier.price_eur) ?? amount(tier.price_center_eur),
      staffId: row.staff_id ?? null,
      staffName,
      date,
      time,
      hourPassed: !startsAt || startsAt.getTime() <= now.getTime(),
      firstName: (row.first_name ?? "").slice(0, 120),
      lastName: (row.last_name ?? "").slice(0, 120),
      email: (row.email ?? "").slice(0, 254),
      phone: (row.phone ?? "").slice(0, 40),
      notes: ownNotesOf(row.notes).slice(0, 4000),
      couponCode,
    };
    return { ok: true, booking };
  } catch (error) {
    console.error(
      "[resumeBooking] unexpected failure",
      error instanceof Error ? error.message : "unknown",
    );
    return NO;
  }
}

const TIMED_OUT = Symbol("timed out");

export async function resumeBookingCore(
  raw: unknown,
  deps: ResumeDeps = {},
): Promise<ResumeResult> {
  try {
    const parsed = resumeSchema.safeParse(raw);
    if (!parsed.success) return NO;

    // The brake is per caller. Without an address there is nobody to count.
    const caller = callerKey(deps.visitor?.ip);
    if (caller && !(deps.brake ?? sharedBrake).take(caller)) return NO;

    // A token that does not check out costs the database nothing.
    const now = deps.now?.() ?? new Date();
    const bookingId = verifyResumeToken(parsed.data.token, now);
    if (!bookingId) return NO;

    const db = deps.db ?? getAdminClient().database;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const over = new Promise<typeof TIMED_OUT>((resolve) => {
      timer = setTimeout(
        () => resolve(TIMED_OUT),
        deps.deadlineMs ?? RESUME_DEADLINE_MS,
      );
    });
    try {
      const answer = await Promise.race([work(db, bookingId, now), over]);
      if (answer !== TIMED_OUT) return answer;
    } finally {
      clearTimeout(timer);
    }
    console.error("[resumeBooking] ran out of time; answered without it");
    return NO;
  } catch {
    return NO;
  }
}
