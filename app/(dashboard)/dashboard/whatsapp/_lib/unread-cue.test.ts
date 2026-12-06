import { describe, expect, test } from "bun:test";
import { badgeText, shouldCue } from "./unread-cue";

describe("when the counter makes a sound", () => {
  test("only when the number goes up between two readings", () => {
    expect(shouldCue(0, 1)).toBe(true);
    expect(shouldCue(3, 4)).toBe(true);
    expect(shouldCue(3, 3)).toBe(false);
    expect(shouldCue(4, 3)).toBe(false);
    expect(shouldCue(2, 0)).toBe(false);
  });

  test("never on the first reading of a page", () => {
    expect(shouldCue(null, 8)).toBe(false);
    expect(shouldCue(null, 0)).toBe(false);
  });
});

describe("the counter's text", () => {
  test("nothing at zero, the number, then 99+", () => {
    expect(badgeText(0)).toBeNull();
    expect(badgeText(null)).toBeNull();
    expect(badgeText(-2)).toBeNull();
    expect(badgeText(Number.NaN)).toBeNull();
    expect(badgeText(1)).toBe("1");
    expect(badgeText(99)).toBe("99");
    expect(badgeText(100)).toBe("99+");
    expect(badgeText(2500)).toBe("99+");
  });
});
