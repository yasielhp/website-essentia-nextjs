import { describe, expect, test } from "bun:test";
import { initialFormState, missingChoices } from "./form-state";

describe("a new contact", () => {
  test("opens with nothing chosen", () => {
    expect(initialFormState).toMatchObject({
      status: "",
      language: "",
      gender: "",
    });
  });

  test("is not saved until status and language are chosen", () => {
    expect(missingChoices(initialFormState)).toEqual({
      status: "selectRequired",
      language: "selectRequired",
    });
    expect(missingChoices({ status: "lead", language: "es" })).toEqual({});
  });
});
