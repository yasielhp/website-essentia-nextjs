"use client";

import { useTranslations } from "next-intl";
import { IconSpinner } from "@/components/ui/icons";
import {
  PARAM_MAX,
  TEMPLATE_LOCALES,
  type TemplateChoice,
  type TemplateLocale,
} from "@/lib/whatsapp/inbox/template-rules";
import type { ReplyNotice } from "../_lib/send-outcome";
import {
  fieldLength,
  previewOf,
  templateSendCheck,
  type TemplateListState,
} from "../_lib/template-state";

/**
 * The part of the closed reply box where the team answers with a template:
 * the language, the template, one field for each `{{n}}`, how she will read it,
 * and the send. PRESENTATION ONLY: what is chosen and typed is kept by
 * `TemplateSlot`, and every decision (what the list is, whether it can be
 * sent, what the message reads like) is a pure function in
 * `../_lib/template-state.ts`.
 *
 * EVERYTHING IS DRAWN AS TEXT. The template's body and what is typed in a field
 * reach this component as plain strings and leave it as text nodes; nothing
 * here builds markup from them. A template is sent with a click, never with
 * Enter in a field: it costs money and cannot be taken back.
 */

export function TemplatePicker({
  state,
  locale,
  onLocale,
  selectedId,
  onSelect,
  values,
  onValue,
  sending,
  notice,
  onSend,
  onRetry,
}: {
  state: TemplateListState;
  locale: TemplateLocale;
  onLocale: (locale: TemplateLocale) => void;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  values: readonly string[];
  onValue: (index: number, text: string) => void;
  sending: boolean;
  notice: ReplyNotice | null;
  onSend: () => void;
  onRetry: () => void;
}) {
  const t = useTranslations("dashboard.whatsappInbox.template");
  const template: TemplateChoice | null =
    state.status === "ready"
      ? (state.templates.find((candidate) => candidate.id === selectedId) ??
        null)
      : null;
  const check = templateSendCheck({ template, values, sending });

  const line = notice ? (
    <p role="alert" className="text-sm text-red-600">
      {t(`errors.${notice}`)}
    </p>
  ) : null;

  if (state.status === "loading") {
    return (
      <div className="flex flex-col gap-2">
        <p
          role="status"
          aria-busy="true"
          className="text-petroleum-400 text-sm"
        >
          {t("loading")}
        </p>
        {/* A refusal that sent the list to be read again still says why. */}
        {line}
      </div>
    );
  }

  if (state.status === "failed") {
    return (
      <div className="flex flex-col items-start gap-2">
        <p role="alert" className="text-sm text-red-600">
          {t("loadFailed")}
        </p>
        <button
          type="button"
          onClick={onRetry}
          className="border-petroleum-700 text-petroleum-700 hover:bg-petroleum-50 rounded-full border px-4 py-1.5 text-sm font-medium"
        >
          {t("retry")}
        </button>
      </div>
    );
  }

  if (state.status === "denied") {
    return (
      <p role="alert" className="text-sm text-red-600">
        {t("denied")}
      </p>
    );
  }

  if (state.status === "blocked") {
    return (
      <p role="alert" className="text-sm text-red-600">
        {t("blocked")}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div>
        <h3 className="text-petroleum-700 text-sm font-medium">
          {t("heading")}
        </h3>
        <p className="text-petroleum-400 mt-0.5 text-xs">{t("intro")}</p>
      </div>

      <label className="flex flex-col gap-1 text-xs">
        <span className="text-petroleum-500">{t("language")}</span>
        <select
          value={locale}
          disabled={sending}
          onChange={(event) =>
            onLocale(event.target.value === "en" ? "en" : "es")
          }
          className="border-sand-300 text-petroleum-700 rounded-xl border bg-white px-3 py-2 text-sm"
        >
          {TEMPLATE_LOCALES.map((code) => (
            <option key={code} value={code}>
              {t(`languages.${code}`)}
            </option>
          ))}
        </select>
      </label>

      {state.status === "empty" ? (
        <p className="text-petroleum-500 text-sm">{t("empty")}</p>
      ) : (
        <>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-petroleum-500">{t("choose")}</span>
            <select
              value={template?.id ?? ""}
              disabled={sending}
              onChange={(event) => onSelect(event.target.value || null)}
              className="border-sand-300 text-petroleum-700 rounded-xl border bg-white px-3 py-2 text-sm"
            >
              <option value="">{t("choosePlaceholder")}</option>
              {state.templates.map((choice) => (
                <option key={choice.id} value={choice.id}>
                  {choice.name}
                </option>
              ))}
            </select>
          </label>

          {template && (
            <>
              {Array.from({ length: template.paramCount }, (_, index) => {
                const length = fieldLength(values[index] ?? "");
                const over = length > PARAM_MAX;
                return (
                  <label key={index} className="flex flex-col gap-1 text-xs">
                    <span className="text-petroleum-500">
                      {t("field", { number: index + 1 })}
                    </span>
                    <input
                      type="text"
                      value={values[index] ?? ""}
                      readOnly={sending}
                      aria-invalid={over}
                      onChange={(event) => onValue(index, event.target.value)}
                      // A template is never sent by Enter: a click, after the
                      // preview has been read.
                      onKeyDown={(event) => {
                        if (event.key === "Enter") event.preventDefault();
                      }}
                      className={`text-petroleum-700 rounded-xl border bg-white px-3 py-2 text-sm outline-none ${
                        over
                          ? "border-red-400"
                          : "border-sand-300 focus:border-petroleum-500"
                      }`}
                    />
                    {length >= Math.floor(PARAM_MAX * 0.85) && (
                      <span
                        className={over ? "text-red-600" : "text-petroleum-300"}
                      >
                        {t("counter", { count: length, max: PARAM_MAX })}
                      </span>
                    )}
                  </label>
                );
              })}

              <div className="bg-sand-50 border-sand-200 rounded-2xl border px-3.5 py-2.5">
                <p className="text-petroleum-400 text-xs">{t("preview")}</p>
                <p className="text-petroleum-700 mt-1 text-sm [overflow-wrap:anywhere] whitespace-pre-wrap">
                  {previewOf(template, values)}
                </p>
              </div>

              {!check.ok && check.reason === "too_long" && (
                <p role="alert" className="text-sm text-red-600">
                  {t("tooLong", { max: PARAM_MAX })}
                </p>
              )}
              {!check.ok &&
                check.reason === "incomplete" &&
                template.paramCount > 0 && (
                  <p className="text-petroleum-400 text-xs">
                    {t("incomplete")}
                  </p>
                )}

              <div>
                <button
                  type="button"
                  disabled={!check.ok}
                  onClick={onSend}
                  className="bg-petroleum-700 hover:bg-petroleum-800 inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-medium text-white transition-colors disabled:pointer-events-none disabled:opacity-50"
                >
                  {sending && <IconSpinner className="size-4 animate-spin" />}
                  {sending ? t("sending") : t("send")}
                </button>
              </div>
            </>
          )}
        </>
      )}
      {line}
    </div>
  );
}
