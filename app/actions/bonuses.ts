"use server";

import {
  ADMIN_ROLES,
  AuthError,
  requireRole,
  type AuthContext,
} from "@/lib/auth-guard";
import { z } from "zod";
import { getAdminClient } from "@/lib/insforge-admin";
import { bookingAccess, contactAccess } from "@/lib/bookings/booking-access";
import { recordBookingEvent } from "@/lib/booking-events/record";
import type { BookingEventActorRole } from "@/lib/booking-events/types";
import {
  USES_SESSION,
  bonusBalance,
  usableBonus,
  type BonusRow,
} from "@/lib/bonuses/balance";
import { bonusExpiry, bonusToday } from "@/lib/bonuses/expiry";
import { bonusLabelEs } from "@/lib/bonuses/label";
import { readBonusUses } from "@/lib/bonuses/uses";
import { isPrepaid } from "@/lib/payments/amounts";
import {
  DESK_METHODS,
  FREE_METHOD,
  canGiveFree,
  type DeskMethod,
} from "@/lib/payments/methods";
import { bonusPlanSchema } from "@/lib/schemas";
import type {
  BonusBooking,
  BonusPaidMethod,
  BonusPlan,
  ContactBonus,
} from "@/types/bonus";

async function authorize(
  accessToken: string | null,
  roles?: Parameters<typeof requireRole>[1],
): Promise<AuthContext | null> {
  try {
    return await requireRole(accessToken, roles);
  } catch (err) {
    if (err instanceof AuthError) return null;
    throw err;
  }
}

type PlanRowDb = {
  id: string;
  tier_id: string;
  sessions: number;
  price_eur: number | string;
  validity_days: number;
  active: boolean;
  service_tiers: {
    label: string | null;
    color: string | null;
    image_url: string | null;
  } | null;
};

/**
 * Every bonus plan. Readable by any dashboard role, because the desk picks one
 * when it sells a bonus; only administrators change them.
 */
export async function fetchBonusPlans(
  accessToken: string | null,
): Promise<BonusPlan[]> {
  if (!(await authorize(accessToken))) return [];

  const { data } = await getAdminClient()
    .database.from("bonus_plans")
    .select(
      "id, tier_id, sessions, price_eur, validity_days, active, service_tiers(label, color, image_url)",
    )
    .order("created_at", { ascending: true });

  return ((data ?? []) as unknown as PlanRowDb[]).map((r) => ({
    id: r.id,
    tierId: r.tier_id,
    tierLabel: r.service_tiers?.label ?? null,
    tierColor: r.service_tiers?.color ?? null,
    tierImageUrl: r.service_tiers?.image_url ?? null,
    sessions: r.sessions,
    priceEur: Number(r.price_eur),
    validityDays: r.validity_days,
    active: r.active,
  }));
}

/** Creates a plan, or updates it when `input.id` is set. Administrators only. */
export async function upsertBonusPlan(
  accessToken: string | null,
  input: unknown,
): Promise<{ error: string | null }> {
  if (!(await authorize(accessToken, ADMIN_ROLES)))
    return { error: "forbidden" };

  const parsed = bonusPlanSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const v = parsed.data;

  const row = {
    tier_id: v.tierId,
    sessions: v.sessions,
    price_eur: v.priceEur,
    validity_days: v.validityDays,
    active: v.active,
  };
  const db = getAdminClient().database;
  const { error } = v.id
    ? await db.from("bonus_plans").update(row).eq("id", v.id)
    : await db.from("bonus_plans").insert([row]);
  if (!error) return { error: null };
  // One plan per session type and number of sessions.
  const { code, message } = error as { code?: string; message?: string };
  if (code === "23505" || message?.includes("duplicate")) {
    return { error: "duplicate" };
  }
  return { error: message ?? "db" };
}

type ContactBonusDb = {
  id: string;
  plan_id: string | null;
  tier_id: string;
  sessions_total: number;
  price_eur: number | string;
  paid_method: BonusPaidMethod | null;
  purchased_at: string;
  expires_at: string;
  notes: string | null;
  /** Missing until the migration that adds them is applied. */
  voided_at?: string | null;
  void_reason?: string | null;
  service_tiers: { label: string | null } | null;
};

type UseRow = {
  id: string;
  date: string | null;
  time: string | null;
  status: string | null;
  bonus_id: string;
};

/** The bonuses a contact bought, with sessions counted from their bookings. */
export async function fetchContactBonuses(
  accessToken: string | null,
  contactId: string,
): Promise<ContactBonus[]> {
  const actor = await authorize(accessToken);
  // A partner, only a client of hers (`contactAccess`).
  if (!actor || !(await contactAccess(actor, contactId))) return [];

  const db = getAdminClient().database;
  const { data } = await db
    .from("contact_bonuses")
    // Every column: naming `voided_at` would fail the whole read on a database
    // that does not have it yet.
    .select("*, service_tiers(label)")
    .eq("contact_id", contactId)
    .order("purchased_at", { ascending: false });
  const bonuses = (data ?? []) as unknown as ContactBonusDb[];
  if (bonuses.length === 0) return [];

  // A session lost under the 24-hour rule comes back as status `lost`, which
  // the balance counts as used.
  const uses: UseRow[] = await readBonusUses(bonuses.map((b) => b.id));

  return bonuses.map((b) => {
    const row: BonusRow = {
      id: b.id,
      tierId: b.tier_id,
      sessionsTotal: b.sessions_total,
      expiresAt: b.expires_at,
      voidedAt: b.voided_at ?? null,
    };
    const mine = uses.filter((u) => u.bonus_id === b.id);
    const { used, remaining } = bonusBalance(
      row,
      mine.map((u) => ({ bonusId: u.bonus_id, status: u.status ?? "" })),
    );
    const bookings: BonusBooking[] = mine.map((u) => ({
      id: u.id,
      date: u.date,
      time: u.time,
      status: u.status,
    }));
    const lost = mine.filter((u) => u.status === "lost").length;
    return {
      id: b.id,
      planId: b.plan_id,
      tierId: b.tier_id,
      tierLabel: b.service_tiers?.label ?? null,
      sessionsTotal: b.sessions_total,
      priceEur: Number(b.price_eur),
      paidMethod: b.paid_method,
      purchasedAt: b.purchased_at,
      expiresAt: b.expires_at,
      notes: b.notes,
      voidedAt: b.voided_at ?? null,
      voidReason: b.void_reason ?? null,
      used,
      remaining,
      lost,
      bookings,
    };
  });
}

/**
 * Sells a bonus to a contact: the plan's sessions, price and session type
 * are copied, so editing the plan later does not rewrite what was bought.
 */
export async function grantContactBonus(
  accessToken: string | null,
  input: {
    contactId: string;
    planId: string;
    paidMethod: DeskMethod;
    notes?: string;
    /** The bonus's own id, so a retried sale does not make a second one. */
    requestId?: string;
  },
): Promise<{ error: string | null }> {
  const actor = await authorize(accessToken);
  if (!actor) return { error: "forbidden" };
  if (!DESK_METHODS.includes(input.paidMethod)) return { error: "invalid" };
  if (input.paidMethod === FREE_METHOD && !canGiveFree(actor.role)) {
    return { error: "forbidden" };
  }
  // A partner, only a client of hers.
  if (!(await contactAccess(actor, input.contactId))) {
    return { error: "forbidden" };
  }
  const { requestId } = input;
  if (requestId !== undefined && !z.guid().safeParse(requestId).success) {
    return { error: "invalid" };
  }

  const db = getAdminClient().database;
  if (requestId) {
    // The same sale asked again is answered as done; the id of another sale
    // is refused.
    const { data: made, error: readError } = await db
      .from("contact_bonuses")
      .select("contact_id, plan_id")
      .eq("id", requestId)
      .maybeSingle();
    if (readError) return { error: "db" };
    const sold = made as { contact_id: string; plan_id: string | null } | null;
    if (sold) {
      return {
        error:
          sold.contact_id === input.contactId && sold.plan_id === input.planId
            ? null
            : "request_used",
      };
    }
  }
  const { data: planData } = await db
    .from("bonus_plans")
    .select("id, tier_id, sessions, price_eur, validity_days, active")
    .eq("id", input.planId)
    .maybeSingle();
  const plan = planData as {
    id: string;
    tier_id: string;
    sessions: number;
    price_eur: number | string;
    validity_days: number;
    active: boolean;
  } | null;
  if (!plan || !plan.active) return { error: "plan_unavailable" };

  const purchasedAt = bonusToday();
  const { error } = await db.from("contact_bonuses").insert([
    {
      ...(requestId ? { id: requestId } : {}),
      contact_id: input.contactId,
      plan_id: plan.id,
      tier_id: plan.tier_id,
      sessions_total: plan.sessions,
      price_eur: Number(plan.price_eur),
      paid_method: input.paidMethod,
      purchased_at: purchasedAt,
      expires_at: bonusExpiry(purchasedAt, plan.validity_days),
      notes: input.notes?.trim() || null,
      created_by: actor.userId,
    },
  ]);
  if (error) {
    console.error("[bonuses] could not grant the bonus:", error);
    return { error: "failed" };
  }
  return { error: null };
}

type BookingForBonus = {
  contact_id: string | null;
  tier_id: string | null;
  bonus_id: string | null;
  payment_mode: string | null;
  amount_paid_eur: number | string | null;
  coupon_id: string | null;
};

/** What drawing a session takes from the screen: the two ids. */
const assignInput = z.strictObject({ bookingId: z.guid(), bonusId: z.guid() });

/**
 * Draws one session of a bonus for an existing booking.
 *
 * Refuses a booking that already took money: swapping its payment for a bonus
 * would silently erase what was collected. The bonus must be the client's,
 * for the booking's session type, unexpired and with a session left.
 */
export async function assignBookingBonus(
  accessToken: string | null,
  input: { bookingId: string; bonusId: string },
): Promise<{ error: string | null }> {
  const actor = await authorize(accessToken);
  if (!actor) return { error: "forbidden" };

  // A booking id and a bonus id, nothing else; and a booking this member of
  // the team may act on: admin and staff any, a partner only her own.
  const parsed = assignInput.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const access = await bookingAccess(actor, parsed.data.bookingId);
  if (!access.ok) return { error: access.error };

  const db = getAdminClient().database;
  const { data } = await db
    .from("bookings")
    .select(
      "contact_id, tier_id, bonus_id, payment_mode, amount_paid_eur, coupon_id",
    )
    .eq("id", input.bookingId)
    .maybeSingle();
  const booking = data as BookingForBonus | null;
  if (!booking) return { error: "not_found" };
  if (!booking.contact_id || !booking.tier_id) return { error: "no_contact" };
  // Already paid for another way, or given away: drawing a session would
  // spend it on something that costs nothing.
  if (booking.bonus_id || isPrepaid(booking.payment_mode)) {
    return { error: "already_assigned" };
  }
  if (Number(booking.amount_paid_eur ?? 0) > 0) return { error: "has_payment" };
  // A booking of the web form waiting for its payment can carry a coupon (and
  // a live use of it). Paying it with a voucher would leave it `paid` with
  // `coupon_id` and its use still on it: the coupon would be spent on a
  // session that cost nothing, and the booking page would show a discount
  // nobody gave. The coupon is not detached from here: taking a coupon off a
  // booking is the client's choice (`setBookingCoupon`) or the checkout's, and
  // the team removes it knowingly, then draws the session.
  if (booking.coupon_id) return { error: "has_coupon" };

  const bonuses = await fetchContactBonuses(accessToken, booking.contact_id);
  const rows: BonusRow[] = bonuses.map((b) => ({
    id: b.id,
    tierId: b.tierId,
    sessionsTotal: b.sessionsTotal,
    expiresAt: b.expiresAt,
    voidedAt: b.voidedAt,
  }));
  const uses = bonuses.flatMap((b) =>
    b.bookings.map((u) => ({ bonusId: b.id, status: u.status ?? "" })),
  );
  const usable = usableBonus(
    rows.filter((r) => r.id === input.bonusId),
    uses,
    booking.tier_id,
    bonusToday(),
  );
  const chosen = bonuses.find((b) => b.id === input.bonusId);
  if (!usable || !chosen) return { error: "not_usable" };

  const { error } = await db
    .from("bookings")
    .update({
      bonus_id: usable.id,
      payment_mode: "bonus",
      payment_status: "paid",
      amount_paid_eur: 0,
    })
    .eq("id", input.bookingId)
    .is("bonus_id", null);
  if (error) {
    console.error("[bonuses] the database refused it:", error);
    return { error: "failed" };
  }

  // The sessions are counted, not reserved: two bookings assigned to the last
  // session at the same moment both pass the check above, and the bonus can be
  // voided or cut down in between. Read and count again now that this one is
  // written, and give it back if the bonus no longer holds it.
  // Lost sessions count too: a session cancelled late is used up.
  const after = await readBonus(usable.id);
  const count = (await readBonusUses([usable.id])).filter((u) =>
    USES_SESSION.has(u.status),
  ).length;
  if (
    !after ||
    after === "failed" ||
    after.voided_at ||
    count > after.sessions_total
  ) {
    await db
      .from("bookings")
      .update({
        bonus_id: null,
        payment_mode: "none",
        payment_status: "pending",
      })
      .eq("id", input.bookingId)
      .eq("bonus_id", usable.id);
    return { error: "not_usable" };
  }

  await recordBookingEvent({
    bookingId: input.bookingId,
    channel: "system",
    event: "edited",
    actorId: actor.userId,
    actorRole: actor.role as BookingEventActorRole,
    summary: `Sesión descontada del ${bonusLabelEs(chosen.sessionsTotal)} (${chosen.used + 1}/${chosen.sessionsTotal})`,
    payload: { bonusId: usable.id },
  });
  return { error: null };
}

/** Gives the session back: the booking goes back to unpaid and the bonus regains it. */
export async function clearBookingBonus(
  accessToken: string | null,
  bookingId: string,
): Promise<{ error: string | null }> {
  const actor = await authorize(accessToken);
  if (!actor) return { error: "forbidden" };

  // The same rule as drawing one: a partner gives back only on her own.
  const access = await bookingAccess(actor, bookingId);
  if (!access.ok) return { error: access.error };

  const db = getAdminClient().database;
  const { data } = await db
    .from("bookings")
    .select("bonus_id, contact_bonuses(sessions_total)")
    .eq("id", bookingId)
    .maybeSingle();
  const booking = data as unknown as {
    bonus_id: string | null;
    contact_bonuses: { sessions_total: number } | null;
  } | null;
  if (!booking?.bonus_id) return { error: "not_found" };

  const { error } = await db
    .from("bookings")
    .update({
      bonus_id: null,
      payment_mode: "none",
      payment_status: "pending",
      amount_paid_eur: 0,
    })
    .eq("id", bookingId);
  if (error) {
    console.error("[bonuses] the database refused it:", error);
    return { error: "failed" };
  }

  await recordBookingEvent({
    bookingId,
    channel: "system",
    event: "edited",
    actorId: actor.userId,
    actorRole: actor.role as BookingEventActorRole,
    summary: `Retirado el ${bonusLabelEs(booking.contact_bonuses?.sessions_total ?? 0)} de la reserva`,
    payload: { bonusId: booking.bonus_id },
  });
  return { error: null };
}

/** Changing, voiding and deleting a sold bonus: never a partner's. */
function managesBonuses(actor: AuthContext): boolean {
  return actor.role === "admin" || actor.role === "staff";
}

/**
 * The row of one bonus, every column (`voided_at` and `void_reason` are only
 * there once their migration is applied). `failed` when it cannot be read.
 */
async function readBonus(bonusId: string) {
  const { data, error } = await getAdminClient()
    .database.from("contact_bonuses")
    .select("*")
    .eq("id", bonusId)
    .maybeSingle();
  if (error) return "failed" as const;
  return data as
    (Omit<ContactBonusDb, "service_tiers"> & { contact_id: string }) | null;
}

const updateInput = z
  .strictObject({
    bonusId: z.string().min(1),
    sessionsTotal: z.number().int().min(1).max(50).optional(),
    expiresAt: z.iso.date().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .refine(
    (v) =>
      v.sessionsTotal !== undefined ||
      v.expiresAt !== undefined ||
      v.notes !== undefined,
  );

export type UpdateBonusError =
  | "forbidden"
  | "invalid"
  | "not_found"
  | "voided"
  | "below_used"
  | "before_purchase"
  | "changed"
  | "failed";

/**
 * Changes a sold bonus: its last day, its number of sessions and its notes.
 * Never the price nor how it was paid. Only what is sent is written.
 *
 * The sessions never go under the ones already used (lost ones included). The
 * count is checked before writing and again after: a booking that drew a
 * session in between makes one of the two sides undo its own write
 * (`assignBookingBonus` reads the total back the same way).
 */
export async function updateContactBonus(
  accessToken: string | null,
  input: {
    bonusId: string;
    sessionsTotal?: number;
    expiresAt?: string;
    notes?: string | null;
  },
): Promise<{ error: UpdateBonusError | null }> {
  const actor = await authorize(accessToken);
  if (!actor || !managesBonuses(actor)) return { error: "forbidden" };
  const parsed = updateInput.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { bonusId, sessionsTotal, expiresAt, notes } = parsed.data;

  const bonus = await readBonus(bonusId);
  if (bonus === "failed") return { error: "failed" };
  if (!bonus) return { error: "not_found" };
  if (bonus.voided_at) return { error: "voided" };
  if (expiresAt !== undefined && expiresAt < bonus.purchased_at.slice(0, 10)) {
    return { error: "before_purchase" };
  }

  const usedSessions = async () =>
    (await readBonusUses([bonusId], { strict: true })).filter((u) =>
      USES_SESSION.has(u.status),
    ).length;
  // Only a lower total can leave a session without room.
  const lowered =
    sessionsTotal !== undefined && sessionsTotal < bonus.sessions_total
      ? sessionsTotal
      : null;

  const next = {
    ...(sessionsTotal !== undefined ? { sessions_total: sessionsTotal } : {}),
    ...(expiresAt !== undefined ? { expires_at: expiresAt } : {}),
    ...(notes !== undefined ? { notes: notes || null } : {}),
  };
  const previous = {
    sessions_total: bonus.sessions_total,
    expires_at: bonus.expires_at,
    notes: bonus.notes,
  };
  const db = getAdminClient().database;
  try {
    if (lowered !== null && (await usedSessions()) > lowered) {
      return { error: "below_used" };
    }
    // Only over the total that was read: two people at once do not overwrite
    // each other's sessions. And never over a bonus voided in between.
    let write = db
      .from("contact_bonuses")
      .update(next)
      .eq("id", bonusId)
      .eq("sessions_total", bonus.sessions_total);
    if (bonus.voided_at !== undefined) write = write.is("voided_at", null);
    const { data: written, error } = await write.select("id");
    if (error) {
      console.error("[bonuses] could not change the bonus:", error);
      return { error: "failed" };
    }
    if (((written ?? []) as unknown[]).length === 0) {
      return { error: "changed" };
    }
    if (lowered !== null) {
      let fits = false;
      try {
        fits = (await usedSessions()) <= lowered;
      } finally {
        // Put back also when the second count cannot be made.
        if (!fits) {
          await db
            .from("contact_bonuses")
            .update(previous)
            .eq("id", bonusId)
            .eq("sessions_total", lowered);
        }
      }
      if (!fits) return { error: "below_used" };
    }
  } catch (err) {
    console.error("[bonuses] could not change the bonus:", err);
    return { error: "failed" };
  }
  console.info("[bonuses] changed a bonus", { bonusId, by: actor.userId });
  return { error: null };
}

const voidInput = z.strictObject({
  bonusId: z.string().min(1),
  reason: z.string().trim().max(500).optional(),
});

export type VoidBonusError =
  "forbidden" | "invalid" | "not_found" | "not_ready" | "failed";

/**
 * Voids a bonus: nothing more can be drawn from it, and it stays on the
 * client's file with its history. Bookings it already covers are left as they
 * are. No money moves: a refund is made apart. Voiding one already voided
 * answers as done. `not_ready` while the database lacks the columns
 * (`20261225_bonus_void.sql`).
 */
export async function voidContactBonus(
  accessToken: string | null,
  input: { bonusId: string; reason?: string },
): Promise<{ error: VoidBonusError | null }> {
  const actor = await authorize(accessToken);
  if (!actor || !managesBonuses(actor)) return { error: "forbidden" };
  const parsed = voidInput.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { bonusId, reason } = parsed.data;

  const bonus = await readBonus(bonusId);
  if (bonus === "failed") return { error: "failed" };
  if (!bonus) return { error: "not_found" };
  if (bonus.voided_at) return { error: null };

  const { error } = await getAdminClient()
    .database.from("contact_bonuses")
    .update({
      voided_at: new Date().toISOString(),
      voided_by: actor.userId,
      void_reason: reason || null,
    })
    .eq("id", bonusId)
    .is("voided_at", null);
  if (error) {
    console.error("[bonuses] could not void the bonus:", error);
    // PostgREST's and Postgres' word for a column that is not there.
    const { code } = error as { code?: string };
    return {
      error: code === "PGRST204" || code === "42703" ? "not_ready" : "failed",
    };
  }
  console.info("[bonuses] voided a bonus", { bonusId, by: actor.userId });
  return { error: null };
}

/**
 * Removes a bonus that was added by mistake. Only while nothing has been taken
 * from it: a bonus with a session on a booking is money and history, and the
 * way to undo those is on each booking. Also refused once sold online, where
 * the client paid for it.
 */
export async function deleteContactBonus(
  accessToken: string | null,
  bonusId: string,
): Promise<{
  error:
    | "forbidden"
    | "not_found"
    | "voided"
    | "in_use"
    | "paid_online"
    | "failed"
    | null;
}> {
  const actor = await authorize(accessToken);
  if (!actor || !managesBonuses(actor)) return { error: "forbidden" };

  const bonus = await readBonus(bonusId);
  if (bonus === "failed") return { error: "failed" };
  if (!bonus) return { error: "not_found" };
  // A voided bonus is kept for its history.
  if (bonus.voided_at) return { error: "voided" };
  if (bonus.paid_method === "online") return { error: "paid_online" };

  const db = getAdminClient().database;
  const { count, error: countError } = await db
    .from("bookings")
    .select("id", { count: "exact", head: true })
    .eq("bonus_id", bonusId);
  if (countError) return { error: "failed" };
  if ((count ?? 0) > 0) return { error: "in_use" };

  const { error } = await db.from("contact_bonuses").delete().eq("id", bonusId);
  if (error) return { error: "failed" };
  console.info("[bonuses] deleted an unused bonus", {
    bonusId,
    by: actor.userId,
  });
  return { error: null };
}
