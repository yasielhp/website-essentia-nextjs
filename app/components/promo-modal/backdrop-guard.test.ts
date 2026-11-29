import { describe, expect, test } from "bun:test";
import { createBackdropGuard } from "./backdrop-guard";

describe("a click on the backdrop", () => {
  test("closes the dialog when the press began on the backdrop too", () => {
    const guard = createBackdropGuard();
    guard.press(true);
    expect(guard.click(true)).toBe(true);
  });

  test("does NOT close it when the press began inside the card (selecting text and letting go outside)", () => {
    const guard = createBackdropGuard();
    guard.press(false);
    expect(guard.click(true)).toBe(false);
  });

  test("does not close it for a click that has no press before it", () => {
    expect(createBackdropGuard().click(true)).toBe(false);
  });

  test("never closes it for a click inside the card, whatever the press was", () => {
    const guard = createBackdropGuard();
    guard.press(true);
    expect(guard.click(false)).toBe(false);
  });

  test("each press is good for one click: a second click needs its own press", () => {
    const guard = createBackdropGuard();
    guard.press(true);
    expect(guard.click(true)).toBe(true);
    expect(guard.click(true)).toBe(false);
  });

  test("a press inside the card cancels an earlier press on the backdrop", () => {
    const guard = createBackdropGuard();
    guard.press(true);
    guard.press(false);
    expect(guard.click(true)).toBe(false);
  });
});
