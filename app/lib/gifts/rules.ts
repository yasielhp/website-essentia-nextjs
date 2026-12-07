import { randomInt } from "node:crypto";

/**
 * Rules of a gift card, pure and free of any database or bank.
 *
 * The card gives ONE session of ONE treatment (never an amount): it is bought
 * at the treatment's price of the day, which is the price it keeps whatever
 * the centre charges later.
 */

/**
 * How long a card is valid, in months from the day it was paid (the owner has
 * not answered: the plan proposes 12). ONE line to change.
 */
export const GIFT_VALID_MONTHS = 12;

/**
 * The Canary hour from which a gift is delivered on the day it was set for
 * (08:00): a card scheduled for a day never arrives in the middle of the night.
 * A gift to be sent "right after payment" ignores it.
 */
export const DELIVERY_HOUR_CANARY = 8;

const TIME_ZONE = "Atlantic/Canary";

/** Today as the centre reads it (`YYYY-MM-DD`, Atlantic/Canary). */
export function canaryToday(now: Date = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: TIME_ZONE });
}

/** The hour of the day on the Canary clock, 0 to 23. */
export function canaryHour(now: Date = new Date()): number {
  const hour = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    hour: "2-digit",
    hourCycle: "h23",
  })
    .formatToParts(now)
    .find((part) => part.type === "hour")?.value;
  return Number(hour);
}

/** Days in a month (`month` is 1 to 12). */
function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** A `YYYY-MM-DD` plus whole months, the day clamped to the month's last. */
export function addMonthsToDay(day: string, months: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const clamped = Math.min(d, daysInMonth(year, month));
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(clamped).padStart(2, "0")}`;
}

/**
 * The last day a card can be used (`YYYY-MM-DD`): the Canary day it was paid
 * plus `GIFT_VALID_MONTHS`, on the calendar (so the 29th of February becomes
 * the 28th, never March). Inclusive: the card still works that day.
 */
export function giftExpiry(paidAt: Date): string {
  return addMonthsToDay(canaryToday(paidAt), GIFT_VALID_MONTHS);
}

/** No 0 O 1 I L: what is read aloud or copied by hand is not confused. */
export const GIFT_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const GIFT_CODE_LENGTH = 8;

/**
 * A fresh code, `ESS-XXXXXXXX`, drawn with the operating system's random
 * source (never `Math.random`: a code is the card's whole secret). `draw` is
 * for tests.
 */
export function generateGiftCode(
  draw: (maxExclusive: number) => number = (max) => randomInt(max),
): string {
  let body = "";
  for (let i = 0; i < GIFT_CODE_LENGTH; i++) {
    body += GIFT_CODE_ALPHABET[draw(GIFT_CODE_ALPHABET.length)];
  }
  return `ESS-${body}`;
}

const GIFT_CODE_PATTERN = new RegExp(
  `^ESS-[${GIFT_CODE_ALPHABET}]{${GIFT_CODE_LENGTH}}$`,
);

/** Whether a value is a gift code in its exact, upper-case form. */
export function isGiftCode(value: unknown): value is string {
  return typeof value === "string" && GIFT_CODE_PATTERN.test(value);
}

/** Euros as the bank counts them, in whole cents. */
export function eurosToCents(eur: number): number {
  return Math.round(eur * 100);
}
