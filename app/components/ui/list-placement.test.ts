import { afterEach, describe, expect, test } from "bun:test";
import {
  estimateListHeight,
  LIST_CLASS,
  LIST_MAX_PX,
  maxHeightFor,
  measureRoom,
  placeFor,
  placeList,
} from "./list-placement";
import type { SelectOption } from "./option-select";

const opts = (n: number, desc = false): SelectOption<string>[] =>
  Array.from({ length: n }, (_, i) => ({
    value: `v${i}`,
    label: `V${i}`,
    ...(desc ? { desc: "d" } : {}),
  }));

describe("which side a list opens on", () => {
  test("below, when it fits there (even if there is more room above)", () => {
    expect(
      placeFor({ spaceBelow: 400, spaceAbove: 900, listHeight: 300 }),
    ).toBe("bottom");
  });

  test("above, when it does not fit below and fits above", () => {
    expect(
      placeFor({ spaceBelow: 120, spaceAbove: 500, listHeight: 300 }),
    ).toBe("top");
  });

  test("on neither side: the larger one", () => {
    expect(
      placeFor({ spaceBelow: 100, spaceAbove: 250, listHeight: 400 }),
    ).toBe("top");
    expect(
      placeFor({ spaceBelow: 250, spaceAbove: 100, listHeight: 400 }),
    ).toBe("bottom");
  });

  test("a tie goes to below, the default", () => {
    expect(
      placeFor({ spaceBelow: 200, spaceAbove: 200, listHeight: 400 }),
    ).toBe("bottom");
  });

  test("the gap between the button and the list counts: a list that fits only without it does not fit", () => {
    // 300 high needs 308 with the 8 px gap.
    expect(
      placeFor({ spaceBelow: 307, spaceAbove: 900, listHeight: 300 }),
    ).toBe("top");
    expect(
      placeFor({ spaceBelow: 308, spaceAbove: 900, listHeight: 300 }),
    ).toBe("bottom");
  });

  test("a button at the very top of the window opens below, one at the very bottom opens above", () => {
    expect(placeFor({ spaceBelow: 700, spaceAbove: 0, listHeight: 320 })).toBe(
      "bottom",
    );
    expect(placeFor({ spaceBelow: 0, spaceAbove: 700, listHeight: 320 })).toBe(
      "top",
    );
  });
});

describe("how tall the list is expected to be", () => {
  test("two short rows are two short rows, capped at the tallest the list may be", () => {
    expect(estimateListHeight(opts(2), false)).toBe(88);
    expect(estimateListHeight(opts(50), false)).toBe(LIST_MAX_PX);
  });

  test("a row with a description is taller, and the filter box adds its own height", () => {
    expect(estimateListHeight(opts(2, true), false)).toBe(124);
    expect(estimateListHeight(opts(2), true)).toBe(88 + 52);
  });

  test("no options, no list", () => {
    expect(estimateListHeight([], false)).toBe(0);
  });
});

describe("how tall the list may be on the side it opened on", () => {
  test("its usual cap when there is room", () => {
    expect(maxHeightFor("bottom", { above: 100, below: 900 })).toBe(
      LIST_MAX_PX,
    );
    expect(maxHeightFor("top", { above: 900, below: 100 })).toBe(LIST_MAX_PX);
  });

  test("the room there, less the gap and a margin, when that is less", () => {
    expect(maxHeightFor("bottom", { above: 100, below: 266 })).toBe(250);
    expect(maxHeightFor("top", { above: 266, below: 100 })).toBe(250);
  });

  test("never under a usable minimum, so a squeezed list still scrolls inside itself", () => {
    expect(maxHeightFor("bottom", { above: 10, below: 20 })).toBe(160);
  });
});

describe("measuring the button when the list opens", () => {
  const original = (globalThis as { window?: unknown }).window;
  afterEach(() => {
    (globalThis as { window?: unknown }).window = original;
  });
  const button = (top: number, bottom: number) =>
    ({
      getBoundingClientRect: () => ({ top, bottom }),
    }) as unknown as HTMLElement;

  test("the room below and above, in the window", () => {
    (globalThis as { window?: unknown }).window = { innerHeight: 800 };
    expect(measureRoom(button(600, 650))).toEqual({ below: 150, above: 600 });
  });

  test("a button near the bottom of the window opens its list above, shortened to the room if it must", () => {
    (globalThis as { window?: unknown }).window = { innerHeight: 800 };
    const placed = placeList(opts(10, true), false, button(700, 750));
    expect(placed.side).toBe("top");
    expect(placed.maxHeight).toBe(LIST_MAX_PX);
  });

  test("a button near the top opens below", () => {
    (globalThis as { window?: unknown }).window = { innerHeight: 800 };
    const placed = placeList(opts(10, true), false, button(100, 150));
    expect(placed.side).toBe("bottom");
  });

  test("with room on neither side the list takes the larger one and is shortened to it", () => {
    (globalThis as { window?: unknown }).window = { innerHeight: 400 };
    const placed = placeList(opts(10, true), false, button(150, 200));
    // 150 above, 200 below: below is larger
    expect(placed.side).toBe("bottom");
    expect(placed.maxHeight).toBe(184);
  });

  test("with no window, or no button, it is the default: below, the usual cap", () => {
    (globalThis as { window?: unknown }).window = undefined;
    expect(placeList(opts(3), false, button(0, 10))).toEqual({
      side: "bottom",
      maxHeight: undefined,
    });
    (globalThis as { window?: unknown }).window = { innerHeight: 800 };
    expect(placeList(opts(3), false, null)).toEqual({
      side: "bottom",
      maxHeight: undefined,
    });
  });
});

describe("the classes of the list", () => {
  test("below is exactly what both selects always drew", () => {
    expect(LIST_CLASS.bottom).toBe(
      "border-sand-200 absolute top-full right-0 left-0 z-30 mt-2 max-h-80 overflow-auto rounded-2xl border bg-white shadow-lg",
    );
  });

  test("above is the same list on the other side of the button: same width, z-index, shadow and cap", () => {
    expect(LIST_CLASS.top).toContain("bottom-full");
    expect(LIST_CLASS.top).toContain("mb-2");
    expect(LIST_CLASS.top).not.toContain("top-full");
    expect(LIST_CLASS.top).not.toContain("mt-2");
    for (const shared of [
      "absolute",
      "right-0",
      "left-0",
      "z-30",
      "max-h-80",
      "overflow-auto",
      "rounded-2xl",
      "shadow-lg",
    ]) {
      expect(LIST_CLASS.top).toContain(shared);
    }
  });
});
