import { localDay } from "@/lib/campaigns/automation-rules";

/**
 * TEMPORARY STUB of the gift contract (track T4a owns the real file).
 */

/** How long a gift card can be redeemed, from the day it was paid. */
export const GIFT_VALID_MONTHS = 12;

/** The hour (Canary clock) from which a scheduled card may go out. */
export const DELIVERY_HOUR_CANARY = 8;

/** Today as the centre reads it (`YYYY-MM-DD`, Atlantic/Canary). */
export function canaryToday(now: Date): string {
  return localDay(now);
}

/** The last day a card paid at `paidAt` can be redeemed (`YYYY-MM-DD`). */
export function giftExpiry(paidAt: Date): string {
  const [y, m, d] = canaryToday(paidAt).split("-").map(Number) as [
    number,
    number,
    number,
  ];
  const total = m - 1 + GIFT_VALID_MONTHS;
  const year = y + Math.floor(total / 12);
  const month = total % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(d, last)))
    .toISOString()
    .slice(0, 10);
}

const CODE_PATTERN = /^ESS-[A-HJKMNP-Z2-9]{8}$/;

/** Whether a string has the shape of a gift code (`ESS-XXXXXXXX`). */
export function isGiftCode(value: string): boolean {
  return CODE_PATTERN.test(value);
}
