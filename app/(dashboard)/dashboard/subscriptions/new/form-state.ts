/** The new-subscription form as one value, apart from the page so it can be tested. */

export type FormState = {
  /** A `membership_plans` id; empty until chosen, like `status`. */
  plan: string;
  status: string;
  startDate: string;
  endDate: string;
  notes: string;
};

export type FormAction = {
  type: "SET_FIELD";
  field: keyof FormState;
  value: string;
};

export function initialFormState(startDate: string): FormState {
  return { plan: "", status: "", startDate, endDate: "", notes: "" };
}

export function formReducer(state: FormState, action: FormAction): FormState {
  return { ...state, [action.field]: action.value };
}

/** The first select still to be chosen, or null when the form can be saved. */
export function missingChoice(
  state: Pick<FormState, "plan" | "status">,
): "plan" | "status" | null {
  if (!state.plan) return "plan";
  if (!state.status) return "status";
  return null;
}
