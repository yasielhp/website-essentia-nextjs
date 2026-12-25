/** The new-contact form as one value, shared by the page and its fields. */

import type { ContactStatus } from "@/types/contact";
import type { GenderValue } from "@/constants/gender";
import type { FormErrors, dashboardContactSchema } from "@/lib/schemas";

export type ContactErrors = FormErrors<typeof dashboardContactSchema> & {
  status?: string;
  language?: string;
};

export type FormState = {
  submitting: boolean;
  error: string | null;
  /** The contact that already has the typed email, to link to. */
  existingId: string | null;
  fieldErrors: ContactErrors;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  language: string;
  /** YYYY-MM-DD or "". */
  birthdate: string;
  gender: GenderValue;
  /** Empty until chosen, like `language`. */
  status: ContactStatus | "";
  /** Consent the client gave in person. Off means "not asked", not "no". */
  newsletter: boolean;
};

export type FormAction =
  | {
      type: "SET_FIELD";
      field:
        "firstName" | "lastName" | "email" | "phone" | "language" | "birthdate";
      value: string;
    }
  | { type: "SET_STATUS"; status: ContactStatus }
  | { type: "SET_GENDER"; gender: GenderValue }
  | { type: "TOGGLE_NEWSLETTER" }
  | { type: "SUBMIT_START" }
  | { type: "SUBMIT_ERROR"; message: string; existingId?: string | null }
  | { type: "SET_FIELD_ERRORS"; errors: ContactErrors }
  | { type: "CLEAR_ERROR" };

export const initialFormState: FormState = {
  submitting: false,
  error: null,
  existingId: null,
  fieldErrors: {},
  firstName: "",
  lastName: "",
  email: "",
  phone: "",
  language: "",
  birthdate: "",
  gender: "",
  status: "",
  newsletter: false,
};

/**
 * The selects that must be chosen before the contact can be saved. The value is
 * a key under `dashboard.common`.
 */
export function missingChoices(
  state: Pick<FormState, "status" | "language">,
): Pick<ContactErrors, "status" | "language"> {
  return {
    ...(state.status ? {} : { status: "selectRequired" }),
    ...(state.language ? {} : { language: "selectRequired" }),
  };
}

export function formReducer(state: FormState, action: FormAction): FormState {
  switch (action.type) {
    case "SET_FIELD":
      return {
        ...state,
        [action.field]: action.value,
        fieldErrors: { ...state.fieldErrors, [action.field]: undefined },
      };
    case "SET_FIELD_ERRORS":
      return { ...state, fieldErrors: action.errors, submitting: false };
    case "SET_STATUS":
      return {
        ...state,
        status: action.status,
        fieldErrors: { ...state.fieldErrors, status: undefined },
      };
    case "SET_GENDER":
      return { ...state, gender: action.gender };
    case "TOGGLE_NEWSLETTER":
      return { ...state, newsletter: !state.newsletter };
    case "SUBMIT_START":
      return { ...state, submitting: true, error: null, existingId: null };
    case "SUBMIT_ERROR":
      return {
        ...state,
        submitting: false,
        error: action.message,
        existingId: action.existingId ?? null,
      };
    case "CLEAR_ERROR":
      return { ...state, error: null, existingId: null };
    default:
      return state;
  }
}

// ---------------------------------------------------------------------------
