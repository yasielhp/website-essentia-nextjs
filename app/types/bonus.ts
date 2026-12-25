/** Bonus domain types shared by the dashboard screens and the actions. */

export type BonusPaidMethod =
  "cash" | "card" | "transfer" | "online" | "other" | "free";

/** A template: what a bonus of this kind is, sold to many clients. */
export type BonusPlan = {
  id: string;
  tierId: string;
  tierLabel: string | null;
  /** The session type's calendar colour and picture, for the plan's card. */
  tierColor: string | null;
  tierImageUrl: string | null;
  sessions: number;
  priceEur: number;
  validityDays: number;
  active: boolean;
};

/** A booking that drew a session from a bonus. */
export type BonusBooking = {
  id: string;
  date: string | null;
  time: string | null;
  /**
   * The booking's status, or `lost` for a session cancelled inside the last
   * 24 hours and not given back: the bonus counts it as used.
   */
  status: string | null;
};

/** One bonus a client bought, with its sessions counted from their bookings. */
export type ContactBonus = {
  id: string;
  planId: string | null;
  tierId: string;
  tierLabel: string | null;
  sessionsTotal: number;
  priceEur: number;
  paidMethod: BonusPaidMethod | null;
  purchasedAt: string;
  expiresAt: string;
  notes: string | null;
  /** When the team voided it; null while it stands. */
  voidedAt: string | null;
  voidReason: string | null;
  used: number;
  remaining: number;
  /** Of `used`, the sessions lost to a late cancellation. */
  lost: number;
  bookings: BonusBooking[];
};

/** What the public site may know about a plan on sale, and nothing more. */
export type PublicBonusPlan = {
  id: string;
  sessions: number;
  priceEur: number;
  validityDays: number;
  tierLabel: string;
};
