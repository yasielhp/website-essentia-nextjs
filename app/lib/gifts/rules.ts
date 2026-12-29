/**
 * Rules of a gift card, pure and free of any database or bank. PURE ALSO MEANS
 * BROWSER-SAFE: the purchase schema (`schema.ts`) imports this file and the
 * gift form bundles that, so nothing here may import a server module or
 * `node:*` (the code is DRAWN in `code.ts`; a test follows the imports).
 *
 * The card gives ONE session of ONE treatment (never an amount): it is bought
 * at the treatment's price of the day, which is the price it keeps whatever
 * the centre charges later.
 */

/**
 * How long a card is valid, in months from the day it was paid (the owner has
 * owner chose 3 on 2026-12-29, 12 before). ONE line to change; the Terms
 * and `GIFT_DELIVERY_MAX_MONTHS` of schema.ts follow it.
 */
export const GIFT_VALID_MONTHS = 3;

/**
 * The days a buyer has to withdraw from a card bought at a distance, counted
 * in calendar days from the day it was paid (Terms 3.6; the law's 14 days).
 * The team's «Anular» does not enforce it (a card can be cancelled for another
 * reason): the screen only warns when the days have passed.
 */
export const GIFT_WITHDRAWAL_DAYS = 14;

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

/** Whole calendar days from the day `a` to the day `b` (both `YYYY-MM-DD`). */
function daysBetweenDays(a: string, b: string): number {
  const at = (day: string) => {
    const [y, m, d] = day.split("-").map(Number) as [number, number, number];
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((at(b) - at(a)) / 86_400_000);
}

/**
 * Whether the withdrawal days of a card are still running: the Canary day it
 * was paid plus `GIFT_WITHDRAWAL_DAYS`, inclusive (the 14th day still counts).
 * A card with no payment date has none.
 */
export function withdrawalOpen(
  paidAt: string | Date | null,
  now: Date = new Date(),
): boolean {
  if (paidAt === null) return false;
  const paid = new Date(paidAt);
  if (Number.isNaN(paid.getTime())) return false;
  return (
    daysBetweenDays(canaryToday(paid), canaryToday(now)) <= GIFT_WITHDRAWAL_DAYS
  );
}

/** No 0 O 1 I L: what is read aloud or copied by hand is not confused. */
export const GIFT_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const GIFT_CODE_LENGTH = 8;

const GIFT_CODE_PATTERN = new RegExp(
  `^ESS-[${GIFT_CODE_ALPHABET}]{${GIFT_CODE_LENGTH}}$`,
);

/** Whether a value is a gift code in its exact, upper-case form. */
export function isGiftCode(value: unknown): value is string {
  return typeof value === "string" && GIFT_CODE_PATTERN.test(value);
}

/**
 * A gift's order number (drawn by `orders.ts`): `<8 digits>G<3 digits>` for one
 * paid through the bank, `D` in its place for one created at the desk.
 */
const GIFT_ORDER_PATTERN = /^\d{8}[GD]\d{3}$/;

/** Whether a value is a gift's order number, exactly. */
export function isGiftOrder(value: unknown): value is string {
  return typeof value === "string" && GIFT_ORDER_PATTERN.test(value);
}

/**
 * What the team typed in the gifts list's search, as the list looks it up: a
 * card's code or its bank order (the number the list shows under the code and
 * a booking's history names), matched EXACTLY after trimming and upper-casing.
 * Anything else is null: no partial match, no guessing (a code is worth a
 * session, and the search is not a way to fish for one).
 */
export function giftSearchOf(
  text: string,
): { code: string } | { order: string } | null {
  const query = text.trim().toUpperCase();
  if (isGiftCode(query)) return { code: query };
  if (isGiftOrder(query)) return { order: query };
  return null;
}

/** Euros as the bank counts them, in whole cents. */
export function eurosToCents(eur: number): number {
  return Math.round(eur * 100);
}
