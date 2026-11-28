import { describe, expect, test } from "bun:test";
import { readBadDates } from "./bad-dates";
import { DATE_INPUT_NAMES, keyAddsLineBreak } from "./form-state";

/**
 * The page asks each date box whether it holds half a date. The box is found by
 * its `name`, and the name is the one the page gives it: two ends of one
 * contract, pinned together here and in the page's own test (which renders the
 * boxes and reads the page's source).
 */

/** A form that holds only the boxes it is told of, found by the exact selector. */
const formWith = (boxes: Record<string, { badInput: boolean }>): ParentNode => {
  const asked: string[] = [];
  const form = {
    asked,
    querySelector(selector: string) {
      asked.push(selector);
      const box = boxes[selector];
      return box ? { validity: box } : null;
    },
  };
  return form as unknown as ParentNode;
};
const sel = (name: string) => `input[name="${name}"]`;

describe("the names of the two date boxes", () => {
  test("are the words the page and the browser's form use", () => {
    expect(DATE_INPUT_NAMES).toEqual({
      startsOn: "startsOn",
      endsOn: "endsOn",
    });
  });
});

describe("which boxes hold half a date", () => {
  test("none, when the browser can read both", () => {
    const form = formWith({
      [sel(DATE_INPUT_NAMES.startsOn)]: { badInput: false },
      [sel(DATE_INPUT_NAMES.endsOn)]: { badInput: false },
    });
    expect(readBadDates(form)).toEqual({ startsOn: false, endsOn: false });
  });

  test("the start alone, the end alone, both: each by its own name", () => {
    const only = (start: boolean, end: boolean) =>
      readBadDates(
        formWith({
          [sel(DATE_INPUT_NAMES.startsOn)]: { badInput: start },
          [sel(DATE_INPUT_NAMES.endsOn)]: { badInput: end },
        }),
      );
    expect(only(true, false)).toEqual({ startsOn: true, endsOn: false });
    expect(only(false, true)).toEqual({ startsOn: false, endsOn: true });
    expect(only(true, true)).toEqual({ startsOn: true, endsOn: true });
  });

  test("a box the form does not have (a renamed one) is NOT said to be half typed: only the exact name is asked", () => {
    const form = formWith({
      [sel("startDate")]: { badInput: true },
      [sel("endDate")]: { badInput: true },
    });
    expect(readBadDates(form)).toEqual({ startsOn: false, endsOn: false });
    // The two questions it did put, and nothing else.
    expect((form as unknown as { asked: string[] }).asked).toEqual([
      sel("startsOn"),
      sel("endsOn"),
    ]);
  });

  test("a start answered by the end's name is not mixed up with it", () => {
    const form = formWith({
      [sel(DATE_INPUT_NAMES.startsOn)]: { badInput: true },
    });
    expect(readBadDates(form)).toEqual({ startsOn: true, endsOn: false });
  });

  test("no form (the page is going away) has nothing half typed", () => {
    expect(readBadDates(null)).toEqual({ startsOn: false, endsOn: false });
  });
});

describe("a key press that would add a line break", () => {
  test("Enter does, unless it is confirming an input method's candidate", () => {
    expect(keyAddsLineBreak({ key: "Enter" })).toBe(true);
    expect(keyAddsLineBreak({ key: "Enter", composing: false })).toBe(true);
    expect(keyAddsLineBreak({ key: "Enter", composing: true })).toBe(false);
  });

  test("no other key does", () => {
    for (const key of ["a", " ", "Tab", "Backspace", "ArrowDown", "Escape"]) {
      expect(keyAddsLineBreak({ key })).toBe(false);
    }
  });
});
