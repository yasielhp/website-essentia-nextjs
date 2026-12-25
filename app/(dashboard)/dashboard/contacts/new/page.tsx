"use client";

import { useReducer } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { notifySuccess } from "@/lib/feedback";
import { getAccessToken } from "@/lib/client-session";
import { createContact } from "@/actions/contacts";
import { dashboardContactSchema, parseErrors } from "@/lib/schemas";
import { Button } from "@/components/ui/button";
import { toStoredGender } from "@/constants/gender";
import { ContactFields } from "./contact-fields";
import { formReducer, initialFormState, missingChoices } from "./form-state";

export default function NewContactPage() {
  const t = useTranslations("dashboard.contacts.form");
  const tToasts = useTranslations("dashboard.toasts");
  const tCommon = useTranslations("dashboard.common");
  const { push } = useRouter();
  const [state, dispatch] = useReducer(formReducer, initialFormState);
  const {
    submitting,
    error,
    existingId,
    firstName,
    lastName,
    email,
    phone,
    language,
    gender,
    status,
    newsletter,
    birthdate,
  } = state;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    dispatch({ type: "CLEAR_ERROR" });

    const errors = {
      ...parseErrors(dashboardContactSchema, {
        firstName,
        lastName,
        email,
        phone,
        gender,
      }),
      ...missingChoices(state),
    };
    // `!status` says nothing new to the reader; it tells the types one was chosen.
    if (Object.keys(errors).length > 0 || !status) {
      dispatch({ type: "SET_FIELD_ERRORS", errors });
      return;
    }

    dispatch({ type: "SUBMIT_START" });

    const result = await createContact(getAccessToken(), {
      firstName,
      lastName,
      email,
      phone,
      gender: toStoredGender(gender),
      language: language === "es" ? "es" : "en",
      status,
      birthdate,
      newsletter,
    }).catch(() => ({ ok: false as const, error: "failed" as const }));

    if (!result.ok) {
      dispatch({
        type: "SUBMIT_ERROR",
        message: t(result.error === "exists" ? "exists" : "createFailed"),
        existingId: result.error === "exists" ? result.id : null,
      });
      return;
    }

    notifySuccess(tToasts("contactCreated"));
    push("/dashboard/users");
  }

  return (
    <div className="px-6 py-8 lg:px-10">
      <form onSubmit={(e) => void handleSubmit(e)} noValidate>
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="font-display text-petroleum-700 text-3xl">
              {t("title")}
            </h1>
          </div>

          <div className="flex items-center gap-3">
            <Button variant="outline" size="md" href="/dashboard/users">
              {tCommon("cancel")}
            </Button>
            <Button
              type="submit"
              variant="solid"
              size="md"
              disabled={submitting}
            >
              {submitting ? t("creating") : t("addContact")}
            </Button>
          </div>
        </div>

        {error && (
          <p
            role="alert"
            className="mb-6 flex flex-wrap items-center gap-x-3 rounded-xl bg-red-100 px-4 py-3 text-sm text-red-600"
          >
            {error}
            {existingId && (
              <Link
                href={`/dashboard/contacts/${existingId}`}
                className="inline-flex min-h-11 items-center font-medium underline md:min-h-0"
              >
                {t("openExisting")}
              </Link>
            )}
          </p>
        )}

        <div className="grid grid-cols-1 gap-6">
          <ContactFields state={state} dispatch={dispatch} />
        </div>
      </form>
    </div>
  );
}
