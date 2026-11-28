/**
 * Keeps the page behind the window from scrolling while it is open, WITHOUT the
 * page jumping sideways: a page that loses its scrollbar (`overflow: hidden`)
 * gets wider by the scrollbar's width on a desktop browser, and everything
 * centred in it moves. The width is measured BEFORE the lock and given back as
 * padding on the right of the body, and everything is put back as it was when
 * the window closes. Pure over the objects it is handed, so a test needs no
 * browser; the dialog hands it the real ones.
 *
 * (A fixed element, the header, is positioned against the viewport and not the
 * body: it may still shift by half a scrollbar. Nothing here can change that.)
 */

/** The width of the scrollbar: what the window has that the page's width lacks. */
export function scrollbarWidth(
  innerWidth: number,
  clientWidth: number,
): number {
  const width = innerWidth - clientWidth;
  return Number.isFinite(width) && width > 0 ? width : 0;
}

/**
 * The body's padding-right with the scrollbar's width added, or null when
 * there is no scrollbar to make up for. An existing padding is kept, with the
 * width added to it.
 */
export function paddingWithScrollbar(
  existing: string,
  scrollbarPx: number,
): string | null {
  if (!(scrollbarPx > 0)) return null;
  const kept = existing.trim();
  return kept === "" ? `${scrollbarPx}px` : `calc(${kept} + ${scrollbarPx}px)`;
}

export type ScrollLockTarget = {
  body: { style: { overflow: string; paddingRight: string } };
  window: { innerWidth: number };
  root: { clientWidth: number };
};

/** Locks the page's scroll; returns what gives it back exactly as it was. */
export function lockScroll(target: ScrollLockTarget): () => void {
  const { body } = target;
  const before = {
    overflow: body.style.overflow,
    paddingRight: body.style.paddingRight,
  };
  // Measured before the lock: once the scrollbar is gone there is nothing to measure.
  const padded = paddingWithScrollbar(
    before.paddingRight,
    scrollbarWidth(target.window.innerWidth, target.root.clientWidth),
  );
  body.style.overflow = "hidden";
  if (padded !== null) body.style.paddingRight = padded;
  return () => {
    body.style.overflow = before.overflow;
    body.style.paddingRight = before.paddingRight;
  };
}
