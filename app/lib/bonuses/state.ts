import type { ContactBonus } from "@/types/bonus";

export type BonusState = "active" | "used" | "expired" | "voided";

export const BONUS_STATE_CLASS: Record<BonusState, string> = {
  active: "bg-green-100 text-green-700",
  used: "bg-sand-100 text-petroleum-500",
  expired: "bg-red-100 text-red-600",
  voided: "bg-red-100 text-red-600",
};

/**
 * What a bonus is right now, for the client's page and a booking's card. Used
 * up wins over expired: a bonus with nothing left to take is finished whatever
 * the date says. `today` is a Canary day, YYYY-MM-DD.
 */
export function bonusState(
  bonus: Pick<ContactBonus, "voidedAt" | "remaining" | "expiresAt">,
  today: string,
): BonusState {
  if (bonus.voidedAt !== null) return "voided";
  if (bonus.remaining === 0) return "used";
  return bonus.expiresAt < today ? "expired" : "active";
}

/** The client's page, at this bonus. */
export function bonusHref(contactId: string, bonusId: string): string {
  return `/dashboard/contacts/${encodeURIComponent(contactId)}?tab=bonuses&bonus=${encodeURIComponent(bonusId)}`;
}
