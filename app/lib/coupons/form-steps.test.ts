import { describe, expect, test } from "bun:test";
import { emptyForm, type CouponFormState } from "./form-state";
import {
  allAnswered,
  finishStep,
  initialSteps,
  STEP_IDS,
  stepErrors,
  stepOfErrors,
  stepView,
} from "./form-steps";
import { couponInputSchema } from "./input";

const WHOLE = { startsOn: false, endsOn: false };
const LIMITS = STEP_IDS.indexOf("limits");
const form = (extra: Partial<CouponFormState> = {}) => ({
  ...emptyForm(),
  ...extra,
});

describe("the steps of the coupon form", () => {
  test("a new one goes from the first to the last, one open at a time", () => {
    let ui = initialSteps(true, null);
    for (let step = 0; step < STEP_IDS.length; step++) {
      expect(allAnswered(ui)).toBe(false);
      expect(STEP_IDS.map((_, at) => stepView(ui, at))).toEqual(
        STEP_IDS.map((_, at) =>
          at < step ? "folded" : at === step ? "open" : "hidden",
        ),
      );
      ui = finishStep(ui);
    }
    expect(ui).toEqual({ open: null, done: STEP_IDS.length });
    expect(allAnswered(ui)).toBe(true);
  });

  test("changing an earlier step goes back to where she was, not one further", () => {
    const back = { open: 0, done: 3 };
    // The one she had not answered waits: it is not drawn as done.
    expect(stepView(back, 3)).toBe("hidden");
    expect(finishStep(back)).toEqual({ open: 3, done: 3 });
  });

  test("a saved one is all folded, unless something in it needs a look", () => {
    expect(initialSteps(false, null).open).toBeNull();
    expect(initialSteps(false, { eligibility: "whoUnreadable" }).open).toBe(
      STEP_IDS.indexOf("who"),
    );
  });

  test("every field the server can refuse has its step, save the switch", () => {
    for (const field of Object.keys(couponInputSchema.shape)) {
      const step = stepOfErrors({ [field]: "invalidField" });
      if (field === "active") expect(step).toBeNull();
      else expect({ field, step }).not.toEqual({ field, step: null });
    }
    // The first of several.
    expect(
      stepOfErrors({ eligibility: "selectRequired", code: "codeInvalid" }),
    ).toBe(0);
  });

  test("an empty step does not let her through, and says only its own", () => {
    const said = STEP_IDS.map((_, step) => stepErrors(step, form(), WHOLE));
    expect(said).toEqual([
      { code: "codeInvalid", name: "nameRequired" },
      { discountType: "selectRequired" },
      { serviceIds: "selectRequired" },
      // The limits may all stay as they come.
      null,
      { eligibility: "selectRequired" },
    ]);
  });

  test("the dates are judged together while who can use it is still empty", () => {
    expect(
      stepErrors(
        LIMITS,
        form({ startsOn: "2026-12-31", endsOn: "2026-12-01" }),
        WHOLE,
      ),
    ).toEqual({ endsAt: "endBeforeStart" });
    expect(
      stepErrors(LIMITS, form(), { startsOn: true, endsOn: false }),
    ).toEqual({ startsAt: "dateIncomplete" });
  });
});
