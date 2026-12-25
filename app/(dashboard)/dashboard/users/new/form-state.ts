/** The new-person form as one value, shared by the page and its fields. */

import type { GenderValue } from "@/constants/gender";
import type { FormErrors, newDashboardPersonSchema } from "@/lib/schemas";

/**
 * What this form can create.
 *
 * `admin`/`staff`/`partner` are `profiles.role` values and come with an auth
 * account. `client` is not a role at all — it is a `contacts` row with
 * `status = 'client'` and no login. `member` is a `memberships` record that
 * needs a plan and dates.
 */
export type NewUserKind = "admin" | "staff" | "partner" | "client" | "member";

export type SystemRole = "admin" | "staff" | "partner";

export const SYSTEM_ROLES: SystemRole[] = ["admin", "staff", "partner"];

export function isSystemRole(kind: NewUserKind): kind is SystemRole {
  return (SYSTEM_ROLES as NewUserKind[]).includes(kind);
}

export type PersonErrors = FormErrors<typeof newDashboardPersonSchema> & {
  language?: string;
};

export type FormState = {
  submitting: boolean;
  error: string | null;
  /** The contact that already has the address. */
  existingId: string | null;
  fieldErrors: PersonErrors;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  gender: GenderValue;
  /** Empty until chosen, like `role`. */
  language: string;
  role: NewUserKind | "";
};

export type FormAction =
  | {
      type: "SET_FIELD";
      field: "firstName" | "lastName" | "email" | "phone";
      value: string;
    }
  | { type: "SET_ROLE"; role: NewUserKind }
  | { type: "SET_GENDER"; gender: GenderValue }
  | { type: "SET_LANGUAGE"; language: string }
  | { type: "SUBMIT_START" }
  | { type: "SUBMIT_ERROR"; message: string; existingId?: string | null }
  | { type: "SET_FIELD_ERRORS"; errors: PersonErrors }
  | { type: "CLEAR_ERROR" };

export const ROLE_VALUES: NewUserKind[] = [
  "client",
  "member",
  "staff",
  "partner",
  "admin",
];

export const initialState: FormState = {
  submitting: false,
  error: null,
  existingId: null,
  fieldErrors: {},
  firstName: "",
  lastName: "",
  email: "",
  phone: "",
  gender: "",
  language: "",
  role: "",
};

/**
 * The selects that must be chosen before anybody can be created. The value is a
 * key under `dashboard.common`.
 */
export function missingChoices(
  state: Pick<FormState, "role" | "language">,
): Pick<PersonErrors, "role" | "language"> {
  return {
    ...(state.role ? {} : { role: "selectRequired" }),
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
    case "SET_ROLE":
      return {
        ...state,
        role: action.role,
        fieldErrors: { ...state.fieldErrors, role: undefined },
      };
    case "SET_GENDER":
      return { ...state, gender: action.gender };
    case "SET_LANGUAGE":
      return {
        ...state,
        language: action.language,
        fieldErrors: { ...state.fieldErrors, language: undefined },
      };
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
