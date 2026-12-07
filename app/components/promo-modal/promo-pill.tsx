"use client";

import { X } from "lucide-react";

/**
 * The small button that opens the window again, for a visitor who closed it
 * (whether it is on screen is `promoPillShows` in `decide.ts`; the container
 * decides, this only draws). A pill at the bottom of the screen, in the centre:
 * the cookie button sits in the bottom-left corner and the header at the top,
 * so it covers neither.
 *
 *  - Two buttons, never a link: the first opens the window (it never opens by
 *    itself), the second (✕) hides the pill for good for this version.
 *  - No icon: the gift that used to stand before the words was taken off
 *    (the owner's correction of 2026-12-07). The words stand alone.
 *  - Its words: the discount («10 % de descuento») when the window has a
 *    coupon, «−10 % de bienvenida» for a window that asks for an address, else
 *    «Ver la oferta». A screen reader hears what it does before a
 *    discount (`context`, a hidden prefix, so the visible words are still part
 *    of its name); «Ver la oferta» says it already.
 *  - Under the overlays of the site (`z-50`: a picker, a review) and over the
 *    page. While the window is open the pill is HIDDEN (`concealed`: the
 *    `hidden` attribute, so it is off the screen and out of the tab order),
 *    but it stays in the page, so the focus goes back to it when the window
 *    closes, and it comes back with its entrance (`starting:` runs again when
 *    it leaves `display: none`).
 *  - 2 rem above the bottom edge, and 1 rem above a phone's home bar when that
 *    is higher (`safe-area-inset-bottom`), never wider than
 *    the screen less 16 px a side, its words cut with an ellipsis rather than
 *    wrapped; the entrance is a short fade and rise that
 *    `prefers-reduced-motion` turns off (`motion-safe:`), declared in CSS
 *    (`starting:`).
 */
export function PromoPill({
  label,
  context,
  hideLabel,
  concealed,
  onOpen,
  onHide,
}: {
  /** What it shows: the discount, or «Ver la oferta». */
  label: string;
  /** «Volver a abrir la oferta», said before the label; null when the label says it. */
  context: string | null;
  /** «No mostrar más»: the name of the ✕. */
  hideLabel: string;
  /** The window is open: the pill is hidden, and kept for the focus to come back to. */
  concealed: boolean;
  onOpen: () => void;
  onHide: () => void;
}) {
  const focusRing =
    "focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-petroleum-700 focus-visible:outline-none";
  return (
    <div
      data-promo-pill
      hidden={concealed}
      className="bg-petroleum-700 fixed bottom-[max(2rem,calc(env(safe-area-inset-bottom)+1rem))] left-1/2 z-40 flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center rounded-full text-white shadow-lg motion-safe:transition-[opacity,translate] motion-safe:duration-300 motion-safe:ease-out motion-safe:starting:translate-y-4 motion-safe:starting:opacity-0"
    >
      <button
        type="button"
        onClick={onOpen}
        className={`hover:bg-petroleum-800 flex min-h-11 min-w-0 cursor-pointer items-center gap-2 rounded-l-full py-2 pr-3 pl-4 text-sm font-medium transition-colors motion-reduce:transition-none ${focusRing}`}
      >
        {context !== null && <span className="sr-only">{context}: </span>}
        <span className="truncate">{label}</span>
      </button>
      <span aria-hidden="true" className="h-5 w-px shrink-0 bg-white/30" />
      <button
        type="button"
        onClick={onHide}
        aria-label={hideLabel}
        className={`hover:bg-petroleum-800 grid size-11 shrink-0 cursor-pointer place-items-center rounded-r-full transition-colors motion-reduce:transition-none ${focusRing}`}
      >
        <X aria-hidden="true" className="size-4" />
      </button>
    </div>
  );
}
