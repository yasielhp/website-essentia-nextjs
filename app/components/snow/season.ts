/**
 * When it snows on the public site: every year, from 20 December to 6 January
 * (Reyes), both days included, by the calendar in Tenerife; and only for a
 * visitor who has not asked her system for less motion.
 *
 * The season comes back on its own each winter and goes on its own each
 * January: nothing to deploy. To change it, move these two days; to stop it
 * for good, take `<SnowLoader />` out of the page layout.
 *
 * Decided in the BROWSER, when the page has loaded (see `loader.tsx`), and not
 * on the server: the pages are prerendered, and a date read at build time
 * would stay whatever it was on the day of the deploy.
 */
export const SNOW_SEASON = {
  from: { month: 12, day: 20 },
  until: { month: 1, day: 6 },
} as const;

/** The calendar the days are read in. */
export const SNOW_TIME_ZONE = "Atlantic/Canary";

export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

type Day = { month: number; day: number };

/** The month and day `now` falls on in Tenerife, or null for a date that cannot be read. */
export function canaryDay(now: Date): Day | null {
  if (Number.isNaN(now.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: SNOW_TIME_ZONE,
    month: "numeric",
    day: "numeric",
  }).formatToParts(now);
  const month = Number(parts.find((p) => p.type === "month")?.value);
  const day = Number(parts.find((p) => p.type === "day")?.value);
  return month && day ? { month, day } : null;
}

/**
 * Whether `now` falls inside the season, both ends included. A season that
 * runs over the new year (from December to January) wraps round it.
 */
export function inSnowSeason(
  now: Date,
  season: { from: Day; until: Day } = SNOW_SEASON,
) {
  const today = canaryDay(now);
  if (!today) return false;
  const key = (d: Day) => d.month * 100 + d.day;
  const t = key(today);
  const from = key(season.from);
  const until = key(season.until);
  return from <= until ? t >= from && t <= until : t >= from || t <= until;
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
