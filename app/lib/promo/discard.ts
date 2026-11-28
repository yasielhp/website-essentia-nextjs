/**
 * Which "Discard your changes?" question is asked, if any: ONE, as a modal
 * (`ConfirmDialog`), never two at once. Two things can ask it:
 *
 *  - `cancel`: Cancel was pressed with unsaved changes (with none, it leaves at
 *    once and asks nothing);
 *  - `link`: a link that leaves the page was pressed with unsaved changes
 *    (`useUnsavedGuard` stops it and holds where it was going).
 *
 * A modal dialog makes the page behind it inert, so the second cannot normally
 * come while the first is open; this is for the case it somehow does, and it
 * is decided here and not by which `<ConfirmDialog>` the markup happens to draw
 * last. The link wins: it is the question about an address somebody already
 * clicked, and answering "keep editing" must leave the page as it was, with
 * Cancel's question not asked behind it.
 */

export type DiscardAsk = "none" | "link" | "cancel";

export function discardAsk(state: {
  /** Where the intercepted link was going; null when none was. */
  pendingLink: string | null;
  cancelAsked: boolean;
}): DiscardAsk {
  if (state.pendingLink !== null) return "link";
  return state.cancelAsked ? "cancel" : "none";
}

/**
 * The id of what has the focus back when the question closes: Cancel when
 * Cancel asked, the page's title (which takes focus when it opens) when a link
 * did, since the link is not on this page to return to.
 */
export const DISCARD_RETURN_TO: Record<Exclude<DiscardAsk, "none">, string> = {
  cancel: "promo-cancel-button",
  link: "message-title",
};
