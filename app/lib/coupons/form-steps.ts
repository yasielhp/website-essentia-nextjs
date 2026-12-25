import {
  blockedErrors,
  emptyForm,
  type BadDates,
  type CouponFormState,
  type FormErrors,
} from "./form-state";
import type { CouponField } from "./input";

/**
 * The coupon form goes step by step, as a booking and a campaign do: one card
 * is open, and a step that was answered is a line with «Cambiar». Which step
 * owns each field, which one opens next and what a step is judged by is here,
 * pure.
 */

/** The steps in their order. */
export const STEP_IDS = [
  "identity",
  "discount",
  "scope",
  "limits",
  "who",
] as const;
export type StepId = (typeof STEP_IDS)[number];

/** The fields of each step: what is typed in it, and what can be refused in it. */
const STEPS: Record<
  StepId,
  { state: readonly (keyof CouponFormState)[]; errors: readonly CouponField[] }
> = {
  identity: { state: ["code", "name"], errors: ["code", "name"] },
  discount: {
    state: ["discountType", "discountValue"],
    errors: ["discountType", "discountValue"],
  },
  scope: {
    state: ["scope", "serviceIds", "tierIds"],
    errors: ["serviceIds", "tierIds"],
  },
  limits: {
    state: [
      "maxRedemptions",
      "maxPerClient",
      "startsOn",
      "endsOn",
      "originalStartsAt",
      "originalEndsAt",
    ],
    errors: ["maxRedemptions", "maxPerClient", "startsAt", "endsAt"],
  },
  who: {
    state: [
      "who",
      "newClients",
      "newsletterOnly",
      "segmentId",
      "customEligibility",
    ],
    errors: ["eligibility"],
  },
};

/** How far the form has got: `done` steps are answered, `open` is on screen. */
export type StepsUi = { open: number | null; done: number };

/**
 * A new coupon opens on its first step. A saved one has every step answered:
 * all folded, unless what is stored already needs a look (`wrong`).
 */
export function initialSteps(
  creating: boolean,
  wrong: FormErrors | null,
): StepsUi {
  return creating
    ? { open: 0, done: 0 }
    : { open: wrong ? stepOfErrors(wrong) : null, done: STEP_IDS.length };
}

/** The step was answered: on to the first one that is not, or none. */
export function finishStep(ui: StepsUi): StepsUi {
  if (ui.open === null) return ui;
  const done = Math.max(ui.done, ui.open + 1);
  return { open: done < STEP_IDS.length ? done : null, done };
}

/** How a step is drawn; one not answered yet waits while another is changed. */
export function stepView(
  ui: StepsUi,
  step: number,
): "open" | "folded" | "hidden" {
  if (ui.open === step) return "open";
  return step < ui.done ? "folded" : "hidden";
}

export const allAnswered = (ui: StepsUi) => ui.done === STEP_IDS.length;

/** The first step that holds a refused field, or null. */
export function stepOfErrors(errors: FormErrors): number | null {
  const at = STEP_IDS.findIndex((id) =>
    STEPS[id].errors.some((field) => errors[field] !== undefined),
  );
  return at === -1 ? null : at;
}

/** Answers nobody would refuse, for the steps that are not being judged. */
const RIGHT: CouponFormState = {
  ...emptyForm(),
  code: "AAA",
  name: "A",
  discountType: "percent",
  discountValue: "10",
  scope: "all",
  who: "everyone",
};

/**
 * What is wrong in ONE step, or null: the form's own rules over its fields and
 * right answers in the rest, so a rule that looks at two fields (the end before
 * the start) is judged even while a later step is empty.
 */
export function stepErrors(
  step: number,
  state: CouponFormState,
  bad: BadDates,
): FormErrors | null {
  const mine = Object.fromEntries(
    STEPS[STEP_IDS[step]!].state.map((key) => [key, state[key]]),
  );
  return blockedErrors({ ...RIGHT, ...mine }, bad);
}
