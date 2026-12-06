/**
 * The 24-hour window Meta gives to answer a client in free text.
 *
 * PURE and importing nothing: the thread's reply box loads it in the browser.
 *
 * From the client's LAST message there are 24 hours to write to her without a
 * template (and without paying for it); past them Meta refuses the text with
 * error 131047 and only an approved template goes. The window is open while
 * time is left, so "open" and "something remains" are the same fact and the
 * screen can never read «open, 0 minutes left»: at exactly 24 hours it is
 * closed.
 */

export const WINDOW_HOURS = 24;
export const WINDOW_MS = WINDOW_HOURS * 3_600_000;

export type ReplyWindow = {
  /** Free text may be sent: `remainingMs > 0`. */
  open: boolean;
  /** Milliseconds left, between 0 and 24 hours; 0 when closed. */
  remainingMs: number;
};

const CLOSED: ReplyWindow = { open: false, remainingMs: 0 };

/**
 * The window of a conversation whose client last wrote at `lastInboundAt`.
 *
 * Closed when she never wrote, when the instant cannot be read, and when it is
 * 24 hours ago or more. An instant in the FUTURE (a clock a little ahead of
 * ours) cannot make the window longer than the 24 hours Meta grants: it is cut
 * to them. Never throws.
 */
export function replyWindow(
  lastInboundAt: string | number | Date | null | undefined,
  now: Date | number = Date.now(),
): ReplyWindow {
  if (lastInboundAt === null || lastInboundAt === undefined) return CLOSED;
  const last = new Date(lastInboundAt).getTime();
  const current = typeof now === "number" ? now : now.getTime();
  if (!Number.isFinite(last) || !Number.isFinite(current)) return CLOSED;

  const remaining = Math.min(last + WINDOW_MS - current, WINDOW_MS);
  return remaining > 0 ? { open: true, remainingMs: remaining } : CLOSED;
}

/**
 * Hours and minutes left for the reply box's line, rounded UP to the minute so
 * a window that is still open never reads «0 h 0 min».
 */
export function windowRemainingParts(remainingMs: number): {
  hours: number;
  minutes: number;
} {
  const total = Number.isFinite(remainingMs)
    ? Math.min(WINDOW_HOURS * 60, Math.max(0, Math.ceil(remainingMs / 60_000)))
    : 0;
  return { hours: Math.floor(total / 60), minutes: total % 60 };
}
