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
  const clock = String(now.getTime()).slice(-8);
  const salt = String(Math.floor(random())).padStart(3, "0");
  return `${clock}G${salt}`;
}
