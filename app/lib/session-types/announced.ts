import { parseDurationMinutes } from "@/utils/format";

/**
 * The length a session type ADVERTISES, apart from the one it reserves
 * (`service_tiers.announced_minutes` beside `duration_minutes`: a treatment
 * that blocks 150 minutes and is sold as 120).
 *
 * The one rule, for every text a client reads. What blocks the calendar,
 * computes an end time, checks an overlap or is shown to the team keeps using
 * `duration_minutes` and `bookings.duration` and never comes through here.
 *
 * PURE and safe for the browser.
 */
export type TierLengths = {
  duration_minutes?: unknown;
  announced_minutes?: unknown;
};

const wholeMinutes = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const minutes = Number(value);
  return Number.isInteger(minutes) && minutes > 0 ? minutes : null;
};

/**
 * The minutes a client reads for a session type: the advertised ones when they
 * are set, else the reserved ones; null when it has no length. An advertised
 * length longer than the reserved one is not one (the database refuses it).
 */
export function announcedMinutes(tier: TierLengths): number | null {
  const reserved = wholeMinutes(tier.duration_minutes);
  const announced = wholeMinutes(tier.announced_minutes);
  return reserved !== null && announced !== null && announced <= reserved
    ? announced
    : reserved;
}

/**
 * The length a message about a booking states. `stored` is the booking's own
 * (`"150 min"`, the reserved one). It is replaced only when it IS its session
 * type's reserved length and that type advertises another; anything else
 * (no advertised length, a booking of another length) is left as it is.
 */
export function clientDuration<T extends string | null | undefined>(
  stored: T,
  tier: TierLengths | null | undefined,
): T | string {
  if (!stored || !tier) return stored;
  const shown = announcedMinutes(tier);
  const reserved = wholeMinutes(tier.duration_minutes);
  if (shown === null || shown === reserved) return stored;
  return parseDurationMinutes(stored) === reserved ? `${shown} min` : stored;
}
