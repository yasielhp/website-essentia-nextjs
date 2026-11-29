import { describe, expect, test } from "bun:test";
import { enterWouldSubmit } from "./enter-key";

describe("Enter in a box of a form that has its Save elsewhere", () => {
  test.each(["text", "search", "date", "email", "url", "tel", "number"])(
    "an input of type %s: stopped, so it cannot save the form by accident",
    (type) => {
      expect(enterWouldSubmit("Enter", { tagName: "INPUT", type })).toBe(true);
    },
  );

  test("an input with no type is a text box", () => {
    expect(enterWouldSubmit("Enter", { tagName: "INPUT" })).toBe(true);
    expect(enterWouldSubmit("Enter", { tagName: "input", type: "TEXT" })).toBe(
      true,
    );
  });

  test("a textarea keeps Enter: it is a line break (or the form's own rule about one)", () => {
    expect(enterWouldSubmit("Enter", { tagName: "TEXTAREA" })).toBe(false);
  });

  test("a button keeps Enter: it presses the button (Cancel, a switch)", () => {
    expect(
      enterWouldSubmit("Enter", { tagName: "BUTTON", type: "button" }),
    ).toBe(false);
    expect(
      enterWouldSubmit("Enter", { tagName: "BUTTON", type: "submit" }),
    ).toBe(false);
  });

  test("the input types that are buttons keep it too", () => {
    for (const type of ["submit", "button", "reset", "image"]) {
      expect(enterWouldSubmit("Enter", { tagName: "INPUT", type })).toBe(false);
    }
  });

  test("any other key is not Enter", () => {
    for (const key of ["Tab", "Escape", " ", "a", "ArrowDown", "enter"]) {
      expect(enterWouldSubmit(key, { tagName: "INPUT", type: "text" })).toBe(
        false,
      );
    }
  });

  test("no target, or something that is no element, is nothing to stop", () => {
    expect(enterWouldSubmit("Enter", null)).toBe(false);
    expect(enterWouldSubmit("Enter", undefined)).toBe(false);
    expect(enterWouldSubmit("Enter", {})).toBe(false);
  });
});
