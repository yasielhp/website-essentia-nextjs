"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import {
  getWhatsAppWelcome,
  saveWhatsAppWelcome,
} from "@/actions/whatsapp-welcome";
import { LocaleTabs } from "@/components/dashboard/locale-tabs";
import { Button } from "@/components/ui/button";
import { INPUT_CLASS, INVALID_BORDER } from "@/constants/form-styles";
import { getAccessToken } from "@/lib/client-session";
import { notifySuccess } from "@/lib/feedback";
import {
  missingWelcomeTexts,
  WELCOME_AFTER_SILENCE_DAYS,
  WELCOME_LOCALES,
  WELCOME_OFF,
  WELCOME_TEXT_MAX,
  type WelcomeLocale,
  type WelcomeSetting,
} from "@/lib/whatsapp/inbox/welcome-rules";
import { MessageSwitch } from "../../messages/email/message-switch";
import { LinesSkeleton } from "@/components/dashboard/skeletons";

/**
 * «Bienvenida automática de WhatsApp»: the text the inbox sends by itself to a
 * number that writes for the first time, or after a long silence
 * (`app/lib/whatsapp/inbox/welcome-rules.ts` has the rules and says why it is
 * not the assistant). The switch beside the title and one text per language,
 * one language on screen at a time, saved together with one button. BOTH texts
 * are required (the owner's, 2026-12-25): the server refuses a save without
 * one, and the card goes to the language that has none.
 *
 * It lives on the agent's page, in a tab of its own (the owner's, 2026-12-25),
 * but it is NOT the agent: it sends when switched on, with no model behind it.
 *
 * What the card must never do: show a default in place of what could not be
 * read (a save would then write over somebody's text), or hide that the
 * language that is not on screen has no text (its tab carries a dot).
 * Switched off and empty is what a database that never saw it holds.
 *
 * The view is a plain component over what it is handed, so every state can be
 * drawn and tested without the server; the controller reads once on mount and
 * saves on the button.
 */

/**
 * Which read the card is in. `unreadable` is a stored row the schema refuses
 * (reading it again says the same: the card offers to replace it), `replacing`
 * the empty form opened on purpose to write over it, `failed` a read that
 * could not be made (the card offers to try again).
 */
export type WelcomeLoad =
  "loading" | "ready" | "unreadable" | "replacing" | "failed";

/** The words of the last answer, as keys of `…whatsappWelcome.notice`. */
export type WelcomeNotice = "saved" | "invalid" | "failed" | "forbidden" | null;

export function WhatsAppWelcomeView({
  load,
  draft,
  dirty,
  busy,
  notice,
  onChange,
  onSave,
  onRetry,
  onReplace,
}: {
  load: WelcomeLoad;
  draft: WelcomeSetting;
  /** What is in the form is not what was saved. */
  dirty: boolean;
  busy: boolean;
  notice: WelcomeNotice;
  onChange: (next: WelcomeSetting) => void;
  onSave: () => void;
  onRetry: () => void;
  /** Opens the empty form to write over a row that cannot be read. */
  onReplace: () => void;
}) {
  const t = useTranslations("dashboard.settings.whatsappWelcome");
  const id = useId();
  const [locale, setLocale] = useState<WelcomeLocale>("es");
  /** Whether a save was asked for: until then nothing is marked as wrong. */
  const [tried, setTried] = useState(false);
  /** A new object each time a refused save must land on the empty text. */
  const [landing, setLanding] = useState<object | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const missing = missingWelcomeTexts(draft);
  const wrong = tried && missing.includes(locale);
  const length = [...draft[locale]].length;
  const editable = load === "ready" || load === "replacing";

  useEffect(() => {
    if (landing) textRef.current?.focus();
  }, [landing]);

  function submit() {
    if (busy || !dirty) return;
    if (missing.length > 0) {
      setTried(true);
      if (!missing.includes(locale)) setLocale(missing[0]!);
      setLanding({});
      return;
    }
    setTried(false);
    onSave();
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="mb-2 flex min-h-10 items-center justify-between gap-4">
          <h2 className="font-display text-petroleum-700 text-xl">
            {t("heading")}
          </h2>
          {editable && (
            <div className="flex shrink-0 items-center gap-3">
              <span
                aria-hidden="true"
                className="text-petroleum-600 hidden text-sm sm:block"
              >
                {t(draft.enabled ? "on" : "off")}
              </span>
              <MessageSwitch
                id={`${id}-enabled`}
                label={t("switch")}
                checked={draft.enabled}
                busy={busy}
                onToggle={() => onChange({ ...draft, enabled: !draft.enabled })}
              />
            </div>
          )}
        </div>
        <p className="text-petroleum-400 text-sm">
          {t("description", { days: WELCOME_AFTER_SILENCE_DAYS })}
        </p>
      </div>

      {load === "loading" && <LinesSkeleton lines={4} label={t("loading")} />}

      {(load === "failed" || load === "unreadable") && (
        <div className="flex flex-wrap items-center gap-3">
          <p role="alert" className="text-sm text-red-600">
            {t(load === "failed" ? "errors.failed" : "errors.unreadable")}
          </p>
          {load === "failed" ? (
            <Button variant="outline" onClick={onRetry}>
              {t("retry")}
            </Button>
          ) : (
            <Button variant="outline" onClick={onReplace}>
              {t("replace")}
            </Button>
          )}
        </div>
      )}

      {load === "replacing" && (
        <p
          role="status"
          className="rounded-xl bg-yellow-50 px-4 py-3 text-sm text-yellow-800"
        >
          {t("replaceNote")}
        </p>
      )}

      {editable && (
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <div className="flex flex-col gap-4">
            <LocaleTabs
              id={`${id}-language`}
              label={t("language")}
              locales={WELCOME_LOCALES}
              active={locale}
              onChange={setLocale}
              nameOf={(code) => t(`languages.${code}`)}
              incomplete={missing}
              incompleteText={t("incomplete")}
              disabled={busy}
            />
            {/* One text at a time; the other keeps what was typed. */}
            <div key={locale} className="flex flex-col gap-1.5">
              <label
                htmlFor={`${id}-text`}
                className="text-petroleum-500 text-xs font-medium"
              >
                {t(`fields.${locale}.label`)}
                <span aria-hidden="true" className="text-red-400">
                  {" "}
                  *
                </span>
              </label>
              <textarea
                id={`${id}-text`}
                ref={textRef}
                lang={locale}
                rows={5}
                value={draft[locale]}
                disabled={busy}
                spellCheck
                aria-required="true"
                aria-invalid={wrong ? true : undefined}
                aria-describedby={`${wrong ? `${id}-error ` : ""}${id}-help`}
                onChange={(event) =>
                  onChange({ ...draft, [locale]: event.target.value })
                }
                className={`${INPUT_CLASS} ${INVALID_BORDER} resize-y leading-relaxed`}
              />
              {wrong && (
                <p
                  id={`${id}-error`}
                  role="alert"
                  className="text-xs text-red-600"
                >
                  {t("required")}
                </p>
              )}
              <div
                id={`${id}-help`}
                className="text-petroleum-400 flex items-start justify-between gap-3 text-xs"
              >
                <p>{t(`fields.${locale}.help`)}</p>
                <p className={length > WELCOME_TEXT_MAX ? "text-red-600" : ""}>
                  {t("count", { count: length, max: WELCOME_TEXT_MAX })}
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={busy || !dirty}>
              {busy ? t("saving") : t("save")}
            </Button>
            {/* The switch is far from this button: it does nothing until saved. */}
            {dirty && !busy && !notice && (
              <p role="status" className="text-petroleum-400 text-sm">
                {t("unsaved")}
              </p>
            )}
            {notice && (
              <p
                role={notice === "saved" ? "status" : "alert"}
                className={`text-sm ${notice === "saved" ? "text-green-700" : "text-red-600"}`}
              >
                {t(`notice.${notice}`)}
              </p>
            )}
          </div>
        </form>
      )}
    </div>
  );
}

const same = (a: WelcomeSetting, b: WelcomeSetting) =>
  a.enabled === b.enabled && a.es === b.es && a.en === b.en;

/** The tab of the WhatsApp agent's page: reads the setting once and saves it on the button. */
export function WhatsAppWelcomeSettings() {
  const [load, setLoad] = useState<WelcomeLoad>("loading");
  const [saved, setSaved] = useState<WelcomeSetting>(WELCOME_OFF);
  const [draft, setDraft] = useState<WelcomeSetting>(WELCOME_OFF);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<WelcomeNotice>(null);
  // Which read is asked for, and whether it keeps what was typed (after a save
  // that may or may not have landed) or replaces it (the first read, a retry).
  const [attempt, setAttempt] = useState(0);
  const keepDraft = useRef(false);
  const working = useRef(false);
  const t = useTranslations("dashboard.settings.whatsappWelcome");

  useEffect(() => {
    let cancelled = false;
    void getWhatsAppWelcome(getAccessToken()).then(
      (reply) => {
        if (cancelled) return;
        if (reply.ok) {
          setSaved(reply.setting);
          if (!keepDraft.current) setDraft(reply.setting);
          setLoad("ready");
        } else if (reply.error === "unreadable") {
          // After a save that failed while it was being replaced, the text
          // typed stays on screen in the form.
          setLoad(keepDraft.current ? "replacing" : "unreadable");
        } else {
          setLoad("failed");
        }
      },
      () => {
        if (!cancelled) setLoad("failed");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const reread = (keep: boolean) => {
    keepDraft.current = keep;
    setLoad("loading");
    setAttempt((n) => n + 1);
  };

  async function save() {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const reply = await saveWhatsAppWelcome(getAccessToken(), draft);
      if (reply.ok) {
        setSaved(reply.setting);
        setDraft(reply.setting);
        setLoad("ready");
        setNotice("saved");
        notifySuccess(t("notice.saved"));
      } else {
        setNotice(
          reply.error === "invalid"
            ? "invalid"
            : reply.error === "forbidden"
              ? "forbidden"
              : "failed",
        );
        // Nobody knows how a failed write ended: read again, keeping what was
        // typed, so the card shows what the database holds.
        if (reply.error === "failed") reread(true);
      }
    } catch {
      setNotice("failed");
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  return (
    <WhatsAppWelcomeView
      load={load}
      draft={draft}
      // Replacing a row that cannot be read: whatever is saved replaces it.
      dirty={load === "replacing" || !same(draft, saved)}
      busy={busy}
      notice={notice}
      onChange={(next) => {
        setDraft(next);
        setNotice(null);
      }}
      onSave={() => void save()}
      onRetry={() => reread(false)}
      onReplace={() => {
        setSaved(WELCOME_OFF);
        setDraft(WELCOME_OFF);
        setNotice(null);
        setLoad("replacing");
      }}
    />
  );
}
