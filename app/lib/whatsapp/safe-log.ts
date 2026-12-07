/**
 * What of an error may reach the log: PURE.
 *
 * The tables of the WhatsApp inbox and of the agent hold what clients wrote,
 * what an administrator typed to try the agent, the team's opinions and
 * snapshots of a real contact's bookings. PostgREST puts the row it refused in
 * an error's `details` ("Failing row contains (...)"), and what is printed
 * reaches the platform's console and, as breadcrumbs of later events, the error
 * monitor. So an error is never printed as it came: its code and its message,
 * cut (and its name when it is an `Error`), never its `details`, its `hint`,
 * its stack or anything else that hangs off it.
 *
 * `log-guard.test.ts` fails when a log line of the inbox or the agent prints an
 * error object without this.
 */

/** The longest piece of an error that is logged. */
export const LOGGED_MAX = 300;

export function loggable(detail: unknown): unknown {
  if (typeof detail === "string") return detail.slice(0, LOGGED_MAX);
  if (detail === null || typeof detail !== "object") return detail;
  const { code, message } = detail as { code?: unknown; message?: unknown };
  const text = (value: unknown) =>
    typeof value === "string" ? value.slice(0, LOGGED_MAX) : undefined;
  return {
    ...(detail instanceof Error ? { name: detail.name } : {}),
    code: text(code),
    message: text(message),
  };
}
