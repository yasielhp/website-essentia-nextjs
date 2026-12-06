import { OPENING_HOURS } from "@/constants/contact";
import { TIME_ZONE } from "@/utils/format";

/**
 * Whether the centre is open, by the reception hours it publishes
 * (`OPENING_HOURS`, the same constant the site's schema.org data reads).
 *
 * The hours are the wall clock of the Canary Islands, winter and summer: they
 * are read with `Intl` in `Atlantic/Canary`, never with the server's own clock
 * (Vercel runs on UTC, an hour behind the centre in summer), so a laptop in
 * Madrid and a server in Paris answer the same.
 *
 * Used by the cron that emails the office about a client who has waited for an
 * answer, which only does so while somebody is there to give it.
 */

export type OpeningHours = { opens: string; closes: string };

/** `HH:MM` (also `H:MM`) as minutes since midnight; null when it is not a time. */
function minutesOf(clock: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(clock.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

const clockFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  // `h23`: midnight is 00, not 24 (which some engines print for `hour12: false`).
  hourCycle: "h23",
  hour: "2-digit",
  minute: "2-digit",
});

/** Minutes since midnight on the Canary Islands' clock at `instant`; null for an invalid date. */
export function canaryMinutesOfDay(instant: Date | number): number | null {
  const time = typeof instant === "number" ? instant : instant.getTime();
  if (!Number.isFinite(time)) return null;
  const parts = clockFormat.formatToParts(new Date(time));
  const part = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value);
  const hours = part("hour");
  const minutes = part("minute");
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
  return hours * 60 + minutes;
}

/**
 * True from `opens` up to, but not including, `closes`, every day of the week
 * (the hours say nothing else). An invalid instant or hours, and hours where
 * `opens` equals `closes`, are closed: the cron then waits, it never emails
 * out of hours. If `closes` is earlier than `opens` the hours run past
 * midnight.
 */
export function isCentreOpen(
  now: Date | number = Date.now(),
  hours: OpeningHours = OPENING_HOURS,
): boolean {
  const minute = canaryMinutesOfDay(now);
  const opens = minutesOf(hours.opens);
  const closes = minutesOf(hours.closes);
  if (minute === null || opens === null || closes === null) return false;
  if (opens === closes) return false;
  return opens < closes
    ? minute >= opens && minute < closes
    : minute >= opens || minute < closes;
}
