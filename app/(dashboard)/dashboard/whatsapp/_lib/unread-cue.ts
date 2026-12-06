/**
 * When the menu's counter makes a sound, and how it is written: PURE.
 *
 * The cue plays when the number of unread messages goes UP between two
 * readings, and only then: not on the first reading of a page (opening the
 * dashboard with eight waiting is not news), not when it goes down (somebody
 * read them) and not when it stays the same. It is the SUM of her unread
 * messages that is compared, so a second message in a conversation that was
 * already unread raises it too.
 */
export function shouldCue(previous: number | null, next: number): boolean {
  return previous !== null && next > previous;
}

/** The counter's text: nothing at zero, the number up to 99, then «99+». */
export function badgeText(unread: number | null): string | null {
  if (unread === null || !Number.isFinite(unread) || unread <= 0) return null;
  return unread > 99 ? "99+" : String(Math.floor(unread));
}
