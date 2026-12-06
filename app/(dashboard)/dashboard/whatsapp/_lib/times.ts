import { TIME_ZONE, type SupportedLocale } from "@/utils/format";

/**
 * The times the inbox screen prints, all on the wall clock of the Canary
 * Islands (`Atlantic/Canary`, winter and summer), never the browser's or the
 * server's own: the centre's day is the one a message is "today" or
 * "yesterday" in, and a laptop in Madrid and a phone in London must say the
 * same. Pure, and importing nothing server-side.
 */

const intlLocale = (locale: SupportedLocale) =>
  locale === "es" ? "es-ES" : "en-GB";

const dayParts = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const toMs = (value: string | number | Date): number =>
  value instanceof Date
    ? value.getTime()
    : typeof value === "number"
      ? value
      : Date.parse(value);

/** `2026-12-07`: the day of an instant on the Canary clock; null when it is not an instant. */
export function canaryDay(value: string | number | Date): string | null {
  const ms = toMs(value);
  if (!Number.isFinite(ms)) return null;
  const parts = dayParts.formatToParts(new Date(ms));
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  const year = part("year");
  const month = part("month");
  const day = part("day");
  return year && month && day ? `${year}-${month}-${day}` : null;
}

/** The day before a `YYYY-MM-DD` one (calendar arithmetic, no clock involved). */
function previousDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! - 1)).toISOString().slice(0, 10);
}

/** `14:30`: the clock time of an instant, in the Canaries. Empty for an invalid one. */
export function clockOf(
  value: string | number | Date,
  locale: SupportedLocale,
): string {
  const ms = toMs(value);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms).toLocaleTimeString(intlLocale(locale), {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: TIME_ZONE,
  });
}

/** `lun, 7 dic`: a day for a heading, in the Canaries. */
function shortDate(
  value: string | number | Date,
  locale: SupportedLocale,
  withYear: boolean,
): string {
  return new Date(toMs(value)).toLocaleDateString(intlLocale(locale), {
    weekday: withYear ? undefined : "short",
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
    timeZone: TIME_ZONE,
  });
}

export type DayWords = { today: string; yesterday: string };

/**
 * The time on a row of the list: the clock for today, «ayer» for yesterday, a
 * short date for anything older. An instant that cannot be read is empty.
 */
export function listTime(
  value: string | null | undefined,
  now: number,
  locale: SupportedLocale,
  words: DayWords,
): string {
  if (!value) return "";
  const day = canaryDay(value);
  const today = canaryDay(now);
  if (!day || !today) return "";
  if (day === today) return clockOf(value, locale);
  if (day === previousDay(today)) return words.yesterday;
  return shortDate(value, locale, day.slice(0, 4) !== today.slice(0, 4));
}

/** The heading of a day in the thread: «Hoy», «Ayer» or the date. */
export function dayHeading(
  value: string,
  now: number,
  locale: SupportedLocale,
  words: DayWords,
): string {
  const day = canaryDay(value);
  const today = canaryDay(now);
  if (!day || !today) return "";
  if (day === today) return words.today;
  if (day === previousDay(today)) return words.yesterday;
  return new Date(toMs(value)).toLocaleDateString(intlLocale(locale), {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(day.slice(0, 4) !== today.slice(0, 4) ? { year: "numeric" } : {}),
    timeZone: TIME_ZONE,
  });
}
