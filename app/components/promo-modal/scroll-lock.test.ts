import { describe, expect, test } from "bun:test";
import {
  lockScroll,
  paddingWithScrollbar,
  scrollbarWidth,
  type ScrollLockTarget,
} from "./scroll-lock";

const target = (
  inner: number,
  client: number,
  style: { overflow?: string; paddingRight?: string } = {},
): ScrollLockTarget & {
  body: { style: { overflow: string; paddingRight: string } };
} => ({
  body: {
    style: {
      overflow: style.overflow ?? "",
      paddingRight: style.paddingRight ?? "",
    },
  },
  window: { innerWidth: inner },
  root: { clientWidth: client },
});

describe("the width of the scrollbar", () => {
  test("is what the window has that the page's width lacks", () => {
    expect(scrollbarWidth(1280, 1265)).toBe(15);
    expect(scrollbarWidth(1280, 1280)).toBe(0);
    // A phone's overlay scrollbar takes no room.
    expect(scrollbarWidth(390, 390)).toBe(0);
  });

  test("is never negative or not a number", () => {
    expect(scrollbarWidth(1000, 1010)).toBe(0);
    expect(scrollbarWidth(NaN, 1000)).toBe(0);
    expect(scrollbarWidth(1000, Infinity)).toBe(0);
  });
});

describe("the padding that makes up for it", () => {
  test("is the width itself when the body has none, and adds to one it has", () => {
    expect(paddingWithScrollbar("", 15)).toBe("15px");
    expect(paddingWithScrollbar("  ", 15)).toBe("15px");
    expect(paddingWithScrollbar("8px", 15)).toBe("calc(8px + 15px)");
  });

  test("is nothing when there is no scrollbar", () => {
    expect(paddingWithScrollbar("", 0)).toBeNull();
    expect(paddingWithScrollbar("8px", -3)).toBeNull();
    expect(paddingWithScrollbar("", NaN)).toBeNull();
  });
});

describe("locking the page", () => {
  test("stops the scroll and gives the scrollbar's width back as padding, then restores everything", () => {
    const t = target(1280, 1265);
    const unlock = lockScroll(t);
    expect(t.body.style.overflow).toBe("hidden");
    expect(t.body.style.paddingRight).toBe("15px");
    unlock();
    expect(t.body.style.overflow).toBe("");
    expect(t.body.style.paddingRight).toBe("");
  });

  test("measures the scrollbar BEFORE hiding it (afterwards it is gone and there is nothing to measure)", () => {
    // The page's width as the window reports it follows the lock, as in a browser.
    const t = target(1280, 1265);
    let locked = false;
    const root = {
      get clientWidth() {
        return locked ? 1280 : 1265;
      },
    };
    const guarded = {
      body: {
        style: {
          set overflow(value: string) {
            if (value === "hidden") locked = true;
            t.body.style.overflow = value;
          },
          get overflow() {
            return t.body.style.overflow;
          },
          paddingRight: "",
        },
      },
      window: t.window,
      root,
    };
    lockScroll(guarded);
    expect(guarded.body.style.paddingRight).toBe("15px");
  });

  test("a page with no scrollbar (a short page, a phone) gets no padding at all", () => {
    const t = target(390, 390);
    const unlock = lockScroll(t);
    expect(t.body.style.overflow).toBe("hidden");
    expect(t.body.style.paddingRight).toBe("");
    unlock();
    expect(t.body.style.overflow).toBe("");
  });

  test("puts back what the body had, not an empty value: an overflow and a padding of its own come back as they were", () => {
    const t = target(1280, 1265, { overflow: "scroll", paddingRight: "8px" });
    const unlock = lockScroll(t);
    expect(t.body.style.paddingRight).toBe("calc(8px + 15px)");
    unlock();
    expect(t.body.style.overflow).toBe("scroll");
    expect(t.body.style.paddingRight).toBe("8px");
  });
});
