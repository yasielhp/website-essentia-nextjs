import { expect, test } from "bun:test";
import { initialFormState } from "./form-state";

// The page refuses to save while this is empty.
test("a new session opens with no access chosen", () => {
  expect(initialFormState.access).toBe("");
});
