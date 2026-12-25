/**
 * What Google Calendar's callback left in the address of the screen it sends
 * back to (`app/api/google/calendar/callback/route.ts`): which message to show,
 * and the address without those parameters. The value of `error` is only ever
 * compared with the known codes, never shown.
 */

const KNOWN_ERRORS = [
  "access_denied",
  "missing_params",
  "invalid_state",
  "forbidden",
  "token_exchange_failed",
] as const;

const PARAMS = ["error", "calendar_connected", "connected"];

/** A key under `dashboard.calendarReturn`. */
export type CalendarReturnKey =
  "connected" | "failed" | (typeof KNOWN_ERRORS)[number];

export function readCalendarReturn(
  href: string,
): { key: CalendarReturnKey; clean: string } | null {
  const url = new URL(href);
  const error = url.searchParams.get("error");
  const connected =
    url.searchParams.get("calendar_connected") === "1" ||
    url.searchParams.get("connected") === "1";
  if (error === null && !connected) return null;

  for (const param of PARAMS) url.searchParams.delete(param);
  return {
    key:
      error === null
        ? "connected"
        : (KNOWN_ERRORS.find((code) => code === error) ?? "failed"),
    clean: `${url.pathname}${url.search}${url.hash}`,
  };
}
