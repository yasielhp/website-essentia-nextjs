import { getAdminClient } from "@/lib/insforge-admin";
import { USES_SESSION } from "./balance";
import { readBonusUses } from "./uses";

/**
 * SERVER ONLY. Why a cancelled (or draft) booking on a bonus cannot be brought
 * back: doing so draws the session again, and the bonus may have been voided
 * meanwhile, or have no room left (the session went to another booking, or the
 * total was lowered). Null when it can, or when the booking is on no bonus or
 * already holds its session.
 */
export async function reactivationProblem(
  bookingId: string,
): Promise<"bonus_voided" | "bonus_full" | "failed" | null> {
  const db = getAdminClient().database;
  const { data, error } = await db
    .from("bookings")
    .select("status, bonus_id")
    .eq("id", bookingId)
    .maybeSingle();
  if (error) return "failed";
  const booking = data as {
    status: string | null;
    bonus_id?: string | null;
  } | null;
  if (
    !booking?.bonus_id ||
    (booking.status !== "cancelled" && booking.status !== "draft")
  ) {
    return null;
  }
  const { data: row, error: bonusError } = await db
    .from("contact_bonuses")
    .select("*")
    .eq("id", booking.bonus_id)
    .maybeSingle();
  if (bonusError) return "failed";
  const bonus = row as {
    sessions_total: number;
    voided_at?: string | null;
  } | null;
  if (!bonus) return null;
  if (bonus.voided_at) return "bonus_voided";
  // The others: a lost session of this same booking is already counted.
  const others = (await readBonusUses([booking.bonus_id])).filter(
    (u) => u.id !== bookingId && USES_SESSION.has(u.status),
  ).length;
  return others >= bonus.sessions_total ? "bonus_full" : null;
}
