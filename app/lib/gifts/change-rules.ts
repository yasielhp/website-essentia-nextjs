import type { GiftDeskMethod } from "@/lib/gifts/desk-schema";

/**
 * What a gift card is worth once its treatment has been changed, and what is
 * left to pay. Pure and browser-safe: the card's page shows with it what the
 * server charges.
 */

export type GiftChange = {
  id: string;
  gift_card_id: string;
  from_name: string;
  to_name: string;
  /** The difference owed then: 0 when the new one cost no more. */
  extra_cents: number;
  /** How it was paid; `free` when it was let go. Null with no difference. */
  paid_method: GiftDeskMethod | null;
  created_at: string;
};

/** What a card is worth: its price and every difference added since. */
export function giftValueCents(
  priceCents: number,
  changes: readonly Pick<GiftChange, "extra_cents">[],
): number {
  return changes.reduce((sum, change) => sum + change.extra_cents, priceCents);
}

/** What is left to pay for a treatment of this price. Pure. */
export function giftDifferenceCents(
  valueCents: number,
  priceCents: number,
): number {
  return Math.max(0, priceCents - valueCents);
}
