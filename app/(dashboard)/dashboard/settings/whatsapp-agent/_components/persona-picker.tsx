"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { INPUT_CLASS, SELECT_CLASS } from "@/constants/form-styles";
import { searchDeskContacts } from "@/actions/desk-booking";
import { getAccessToken } from "@/lib/client-session";
import type { DeskContactOption } from "@/lib/bookings/desk-consents";
import type { ChatPersona } from "@/lib/whatsapp/agent/playground-state";
import type { AgentLocale } from "@/lib/whatsapp/agent/types";

const MIN_QUERY = 2;
const DEBOUNCE_MS = 300;

/** What the pretend client is: a person who does not exist, or a contact the centre has. */
export type PersonaMode = "fictional" | "contact";

type Status = "idle" | "loading" | "done" | "failed";

const nameOf = (contact: DeskContactOption) =>
  [contact.firstName, contact.lastName].filter(Boolean).join(" ") ||
  contact.email;

/**
 * Who the playground pretends the client is. A fictional one has no bookings;
 * an existing contact is read from the contacts the desk already searches
 * (`searchDeskContacts`, which only an administrator, staff or a partner may
 * call, and which answers a partner her own clients only: this screen is the
 * administrator's), and the agent then reads HER real bookings, exactly as it
 * would for her number. The screen says so before it is chosen.
 *
 * Changing the choice starts a new conversation (`ChatState` empties it): the
 * parent decides that, this only reports what was chosen.
 */
export function PersonaPicker({
  mode,
  onMode,
  persona,
  onPersona,
  disabled,
}: {
  mode: PersonaMode;
  onMode: (mode: PersonaMode) => void;
  persona: ChatPersona;
  onPersona: (persona: ChatPersona) => void;
  disabled: boolean;
}) {
  const t = useTranslations("dashboard.whatsappAgent.playground.persona");
  const id = useId();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<DeskContactOption[]>([]);
  const [status, setStatus] = useState<Status>("idle");
  // Only the answer to the latest question is shown.
  const latest = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  function search(value: string) {
    setQuery(value);
    if (timer.current) clearTimeout(timer.current);
    const ask = ++latest.current;
    const term = value.trim();
    if (term.length < MIN_QUERY) {
      setResults([]);
      setStatus("idle");
      return;
    }
    setStatus("loading");
    timer.current = setTimeout(() => {
      void searchDeskContacts(getAccessToken(), term)
        .then((result) => {
          if (ask !== latest.current) return;
          setResults(result.ok ? result.contacts : []);
          setStatus(result.ok ? "done" : "failed");
        })
        .catch(() => {
          if (ask !== latest.current) return;
          setResults([]);
          setStatus("failed");
        });
    }, DEBOUNCE_MS);
  }

  function choose(contact: DeskContactOption) {
    setQuery("");
    setResults([]);
    setStatus("idle");
    onPersona({
      kind: "contact",
      contactId: contact.id,
      label: nameOf(contact),
    });
  }

  return (
    <fieldset className="flex flex-col gap-2" disabled={disabled}>
      <legend className="text-petroleum-500 mb-1 text-xs font-medium">
        {t("label")}
      </legend>
      <div className="flex flex-col gap-2 sm:flex-row sm:gap-5">
        {(["fictional", "contact"] as const).map((value) => (
          <label
            key={value}
            className="text-petroleum-700 flex items-center gap-2 text-sm"
          >
            <input
              type="radio"
              name={`${id}-mode`}
              value={value}
              checked={mode === value}
              onChange={() => onMode(value)}
              className="accent-petroleum-700 size-4"
            />
            {t(value)}
          </label>
        ))}
      </div>

      {mode === "fictional" && (
        <div className="flex max-w-xs flex-col gap-1.5">
          <label
            htmlFor={`${id}-language`}
            className="text-petroleum-500 text-xs font-medium"
          >
            {t("language")}
          </label>
          <select
            id={`${id}-language`}
            value={persona.kind === "fictional" ? (persona.locale ?? "") : ""}
            onChange={(event) =>
              onPersona({
                kind: "fictional",
                locale: (event.target.value || null) as AgentLocale | null,
              })
            }
            className={SELECT_CLASS}
          >
            <option value="">{t("languageAny")}</option>
            <option value="es">{t("es")}</option>
            <option value="en">{t("en")}</option>
          </select>
        </div>
      )}

      {mode === "contact" && (
        <div className="flex flex-col gap-2">
          <p className="text-petroleum-500 rounded-xl bg-yellow-50 px-3 py-2 text-xs text-yellow-800">
            {t("contactNote")}
          </p>
          {persona.kind === "contact" && (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-petroleum-700 text-sm">
                {t("chosen", { name: persona.label })}
              </p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => onPersona({ kind: "fictional", locale: null })}
              >
                {t("change")}
              </Button>
            </div>
          )}
          {persona.kind !== "contact" && (
            <>
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor={`${id}-search`}
                  className="text-petroleum-500 text-xs font-medium"
                >
                  {t("search")}
                </label>
                <input
                  id={`${id}-search`}
                  type="search"
                  value={query}
                  autoComplete="off"
                  aria-describedby={`${id}-hint`}
                  onChange={(event) => search(event.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
              <p
                id={`${id}-hint`}
                role="status"
                className="text-petroleum-400 text-xs"
              >
                {query.trim().length < MIN_QUERY
                  ? t("typeMore")
                  : status === "loading"
                    ? t("searching")
                    : status === "failed"
                      ? t("searchFailed")
                      : results.length === 0
                        ? t("noResults")
                        : ""}
              </p>
              {results.length > 0 && (
                <ul className="border-sand-200 flex max-h-56 flex-col overflow-auto rounded-xl border bg-white">
                  {results.map((contact) => (
                    <li key={contact.id}>
                      <button
                        type="button"
                        onClick={() => choose(contact)}
                        className="hover:bg-sand-50 focus-visible:ring-petroleum-500 flex w-full flex-col px-4 py-2 text-left text-sm focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset"
                      >
                        <span className="text-petroleum-700 font-medium">
                          {nameOf(contact)}
                        </span>
                        <span className="text-petroleum-400 text-xs">
                          {[contact.email, contact.phone]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      )}
    </fieldset>
  );
}
