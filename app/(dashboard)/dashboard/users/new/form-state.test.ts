import { describe, expect, test } from "bun:test";
import { initialState, missingChoices } from "./form-state";

describe("a new person", () => {
  test("opens with nothing chosen", () => {
    expect(initialState).toMatchObject({ role: "", language: "", gender: "" });
  });

  test("is not saved until role and language are chosen", () => {
    expect(missingChoices(initialState)).toEqual({
      role: "selectRequired",
      language: "selectRequired",
    });
    expect(missingChoices({ role: "client", language: "es" })).toEqual({});
  });
});
