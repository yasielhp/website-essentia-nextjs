import { describe, expect, test } from "bun:test";
import { initialFormState, missingChoice } from "./form-state";

describe("a new subscription", () => {
  test("opens with no plan and no status chosen", () => {
    expect(initialFormState("2026-01-01")).toMatchObject({
      plan: "",
      status: "",
    });
  });

  test("is not saved until both are chosen", () => {
    expect(missingChoice({ plan: "", status: "" })).toBe("plan");
    expect(missingChoice({ plan: "p", status: "" })).toBe("status");
    expect(missingChoice({ plan: "p", status: "active" })).toBeNull();
  });
});
