import { randomInt } from "node:crypto";

/**
 * A Redsys order number for a gift card.
 *
 * Redsys wants 4 to 12 characters, the first four digits. Bookings are twelve
 * digits taken from the clock and a bonus has a `B` in it (`bonusOrderId`); a
 * gift has a `G`, so its order can never equal a booking's or a bonus's and
 * the webhook can look the three up in turn without ever confusing them.
 */
export function giftOrderId(
  now: Date = new Date(),
  random: () => number = () => randomInt(1000),
): string {
  return order("G", now, random);
}

/**
 * The number of a card created at the desk, where there is no bank: the column
 * is required and unique, and the list shows it. A `D` in the gift's `G` place,
 * so it can never be taken for an order Redsys knows.
 */
export function giftDeskOrderId(
  now: Date = new Date(),
  random: () => number = () => randomInt(1000),
): string {
  return order("D", now, random);
}

function order(letter: string, now: Date, random: () => number): string {
  const clock = String(now.getTime()).slice(-8);
  const salt = String(Math.floor(random())).padStart(3, "0");
  return `${clock}${letter}${salt}`;
}
