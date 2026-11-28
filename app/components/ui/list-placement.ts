import type { SelectOption } from "@/components/ui/option-select";

/**
 * Where the list of a select opens: below its button (the default, as it
 * always was), above it, or wherever there is room. Pure, so the rule is
 * tested; the two selects only measure the button when the list is opened and
 * ask here.
 *
 * `"auto"` is for a select near the end of a long page or of the window: a
 * list that opens downward past the last thing on the page makes the page
 * longer and breaks the layout. It opens downward when the list fits below
 * (the usual case, and the same as the default), upward when it does not fit
 * below and fits above, and, when it fits on neither side, on the larger one
 * with its height shortened to the room so it scrolls inside itself.
 */

export type Placement = "bottom" | "top" | "auto";
export type Side = "bottom" | "top";

/** The tallest the list is allowed to be (Tailwind's `max-h-80`, 20rem). */
export const LIST_MAX_PX = 320;
/** The least it is worth opening with: a list squeezed under this is not a list. */
const LIST_MIN_PX = 160;
/** The gap between the button and the list (`mt-2` / `mb-2`) and a margin to the window's edge. */
const GAP_PX = 8;

/** What an option takes in the list: with a description it has a second line. */
const ROW_PX = 44;
const ROW_WITH_DESC_PX = 62;
/** The filter box on top of the list. */
const SEARCH_PX = 52;

/**
 * About how tall the list will be, from its options, before it is drawn (it
 * cannot be measured until it is open, and opening is when the side is
 * decided). An estimate, capped at the tallest the list may be; the list
 * scrolls inside itself, so being a little off never breaks the page.
 */
export function estimateListHeight(
  options: SelectOption<string>[],
  searchable: boolean,
): number {
  const rows = options.reduce(
    (sum, o) => sum + (o.desc ? ROW_WITH_DESC_PX : ROW_PX),
    0,
  );
  return Math.min(LIST_MAX_PX, rows + (searchable ? SEARCH_PX : 0));
}

/**
 * The side the list opens on. Below when it fits there; else above when it
 * fits there; else the larger of the two (below on a tie, the default).
 */
export function placeFor(input: {
  spaceBelow: number;
  spaceAbove: number;
  listHeight: number;
}): Side {
  const { spaceBelow, spaceAbove, listHeight } = input;
  const need = listHeight + GAP_PX;
  if (spaceBelow >= need) return "bottom";
  if (spaceAbove >= need) return "top";
  return spaceAbove > spaceBelow ? "top" : "bottom";
}

/**
 * How tall the list may be on the side it opened on: its usual cap, or the room
 * there when that is less (never under a usable minimum), so it scrolls inside
 * itself instead of running past the window.
 */
export function maxHeightFor(
  side: Side,
  room: { above: number; below: number },
) {
  const available = (side === "top" ? room.above : room.below) - GAP_PX * 2;
  return Math.max(LIST_MIN_PX, Math.min(LIST_MAX_PX, Math.floor(available)));
}

/**
 * Reads the room around a button, in the window. Called when the list opens,
 * in the click or key handler: nothing here is state and nothing is measured
 * in an effect.
 */
export function measureRoom(button: HTMLElement | null): {
  below: number;
  above: number;
} {
  if (!button || typeof window === "undefined") {
    return { below: Infinity, above: 0 };
  }
  const rect = button.getBoundingClientRect();
  return { below: window.innerHeight - rect.bottom, above: rect.top };
}

/** The side and the height cap for a list about to open, for `"auto"`. */
export function placeList(
  options: SelectOption<string>[],
  searchable: boolean,
  button: HTMLElement | null,
): { side: Side; maxHeight: number | undefined } {
  const room = measureRoom(button);
  const side = placeFor({
    spaceBelow: room.below,
    spaceAbove: room.above,
    listHeight: estimateListHeight(options, searchable),
  });
  // Unmeasurable (no window): the default, with the usual cap.
  if (!Number.isFinite(room.below)) return { side, maxHeight: undefined };
  return { side, maxHeight: maxHeightFor(side, room) };
}

/**
 * The classes of the list on each side. The BOTTOM one is, character for
 * character, what both selects always drew (a test pins it, so every existing
 * caller renders as it did); the top one is the same with the list above the
 * button: `bottom-full` and `mb-2` where the other has `top-full` and `mt-2`,
 * the same width, `z-30`, shadow and cap.
 */
export const LIST_CLASS: Record<Side, string> = {
  bottom:
    "border-sand-200 absolute top-full right-0 left-0 z-30 mt-2 max-h-80 overflow-auto rounded-2xl border bg-white shadow-lg",
  top: "border-sand-200 absolute right-0 bottom-full left-0 z-30 mb-2 max-h-80 overflow-auto rounded-2xl border bg-white shadow-lg",
};
