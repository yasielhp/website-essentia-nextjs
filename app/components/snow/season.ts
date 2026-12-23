/**
 * When it snows on the public site: only between these two moments, and only
 * for a visitor who has not asked her system for less motion.
 *
 * The instants are written with their offset. The Canaries are on UTC+0 in
 * winter, so midnight in Tenerife is midnight UTC. SNOW_UNTIL is EXCLUSIVE:
 * the last day with snow is 6 January, Reyes. To switch it off sooner, move
 * SNOW_UNTIL; to bring it back next winter, set both again.
 *
 * Decided in the BROWSER, when the page has loaded (see `loader.tsx`), and not
 * on the server: the pages are prerendered, and a date read at build time
 * would stay whatever it was on the day of the deploy.
 */
export const SNOW_FROM = "2026-12-20T00:00:00+00:00";
export const SNOW_UNTIL = "2027-01-07T00:00:00+00:00";

export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/** Whether `now` falls inside the snow's season (from inclusive, until exclusive). */
export function inSnowSeason(
  now: Date,
  from: string = SNOW_FROM,
  until: string = SNOW_UNTIL,
) {
  const t = now.getTime();
  const start = Date.parse(from);
  const end = Date.parse(until);
  if (Number.isNaN(t) || Number.isNaN(start) || Number.isNaN(end)) return false;
  return t >= start && t < end;
}

/** Whether to start the snow at all: in season, and without reduced motion. */
export function snowWanted({
  now,
  reducedMotion,
}: {
  now: Date;
  reducedMotion: boolean;
}) {
  return !reducedMotion && inSnowSeason(now);
}
