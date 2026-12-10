"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { getBlogAutomation, saveBlogAutomation } from "@/actions/blog";
import { Button } from "@/components/ui/button";
import { INPUT_CLASS } from "@/constants/form-styles";
import { getAccessToken } from "@/lib/client-session";
import { notifySuccess } from "@/lib/feedback";
import {
  BLOG_AUTOMATION_DEFAULTS,
  draftOf,
  settingOf,
  type BlogAutomationDraft,
} from "@/lib/blog/automation-rules";
import { MessageSwitch } from "./messages/email/message-switch";

/**
 * «Automatización del blog»: the emergency switch, the one-click approval and
 * the caps of the blog an assistant writes (plan 2026-12-09, sections 3 and
 * 8). Administrators only (the page decides it on the server; the actions ask
 * again). Saved together with one button, into `app_settings.blog_automation`.
 *
 * In phase 1 nothing obeys it yet, and the card says so: there is no tool
 * that publishes, schedules or makes images. What it must never do is show
 * the proposed values in place of a setting that could not be read (a save
 * would then write over it): a read that fails offers to try again, a stored
 * value the schema refuses offers to replace it, knowingly.
 *
 * The view is a plain component over what it is handed, so every state can be
 * drawn and tested without the server.
 */

export type BlogAutomationLoad =
  "loading" | "ready" | "failed" | "unreadable" | "replacing";

export type BlogAutomationNotice =
  "saved" | "invalid" | "failed" | "forbidden" | "timeout" | null;

const COUNTS = [
  "maxPerDay",
  "maxPerMonth",
  "maxImagesPerMonth",
  "imageBudget",
] as const;

export function BlogAutomationView({
  load,
  draft,
  stored,
  dirty,
  busy,
  notice,
  onChange,
  onSave,
  onRetry,
  onReplace,
}: {
  load: BlogAutomationLoad;
  draft: BlogAutomationDraft;
  /** False while nothing was ever saved: what is shown are the proposed values. */
  stored: boolean;
  dirty: boolean;
  busy: boolean;
  notice: BlogAutomationNotice;
  onChange: (next: BlogAutomationDraft) => void;
  onSave: () => void;
  onRetry: () => void;
  onReplace: () => void;
}) {
  const t = useTranslations("dashboard.settings.blogAutomation");
  const id = useId();

  return (
    <div className="flex flex-col gap-4">
      <div className="min-w-0">
        <div className="mb-2 flex h-10 items-center">
          <h2 className="font-display text-petroleum-700 text-xl">
            {t("heading")}
          </h2>
        </div>
        <p className="text-petroleum-400 max-w-2xl text-sm">
          {t("description")}
        </p>
      </div>

      {load === "loading" && (
        <p role="status" className="text-petroleum-400 text-sm">
          {t("loading")}
        </p>
      )}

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

      {(load === "ready" || load === "replacing") && (
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy && dirty) onSave();
          }}
        >
          {!stored && (
            <p
              role="status"
              className="rounded-xl bg-yellow-50 px-4 py-3 text-sm text-yellow-800"
            >
              {t("defaults")}
            </p>
          )}

          {(["enabled", "requireApproval"] as const).map((key) => (
            <div key={key} className="flex items-start gap-3">
              <MessageSwitch
                id={`${id}-${key}`}
                label={t(key)}
                checked={draft[key]}
                busy={busy}
                onToggle={() => onChange({ ...draft, [key]: !draft[key] })}
              />
              <div className="flex flex-col pt-1">
                <label
                  htmlFor={`${id}-${key}`}
                  className="text-petroleum-600 text-sm"
                >
                  {t(key)}
                </label>
                <p className="text-petroleum-400 text-xs">{t(`${key}Help`)}</p>
              </div>
            </div>
          ))}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {COUNTS.map((key) => (
              <div key={key} className="flex flex-col gap-1.5">
                <label
                  htmlFor={`${id}-${key}`}
                  className="text-petroleum-500 text-xs font-medium"
                >
                  {t(key)}
                </label>
                <input
                  id={`${id}-${key}`}
                  type="text"
                  inputMode={key === "imageBudget" ? "decimal" : "numeric"}
                  value={draft[key]}
                  disabled={busy}
                  onChange={(event) =>
                    onChange({ ...draft, [key]: event.target.value })
                  }
                  className={INPUT_CLASS}
                />
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={busy || !dirty}>
              {busy ? t("saving") : t("save")}
            </Button>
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

const sameDraft = (a: BlogAutomationDraft, b: BlogAutomationDraft) =>
  (Object.keys(a) as (keyof BlogAutomationDraft)[]).every(
    (key) => a[key] === b[key],
  );

const PROPOSED = draftOf(BLOG_AUTOMATION_DEFAULTS);

/** The card of Settings: reads the setting once and saves it on the button. */
export function BlogAutomationSettings() {
  const [load, setLoad] = useState<BlogAutomationLoad>("loading");
  const [saved, setSaved] = useState<BlogAutomationDraft>(PROPOSED);
  const [draft, setDraft] = useState<BlogAutomationDraft>(PROPOSED);
  const [stored, setStored] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<BlogAutomationNotice>(null);
  const [attempt, setAttempt] = useState(0);
  const working = useRef(false);
  const t = useTranslations("dashboard.settings.blogAutomation");

  useEffect(() => {
    let cancelled = false;
    void getBlogAutomation(getAccessToken()).then(
      (reply) => {
        if (cancelled) return;
        if (reply.ok) {
          const value = draftOf(reply.setting);
          setSaved(value);
          setDraft(value);
          setStored(reply.stored);
          setLoad("ready");
        } else {
          setLoad(reply.error === "unreadable" ? "unreadable" : "failed");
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

  async function save() {
    if (working.current) return;
    const setting = settingOf(draft);
    if (!setting) {
      setNotice("invalid");
      return;
    }
    working.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const reply = await saveBlogAutomation(getAccessToken(), setting);
      if (reply.ok) {
        const value = draftOf(reply.setting);
        setSaved(value);
        setDraft(value);
        setStored(true);
        setLoad("ready");
        setNotice("saved");
        notifySuccess(t("notice.saved"));
      } else {
        setNotice(
          reply.error === "invalid" ||
            reply.error === "forbidden" ||
            reply.error === "timeout"
            ? reply.error
            : "failed",
        );
      }
    } catch {
      setNotice("failed");
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  return (
    <BlogAutomationView
      load={load}
      draft={draft}
      stored={stored}
      // Never saved, or replacing a row that cannot be read: saving keeps the
      // proposed values too.
      dirty={load === "replacing" || !stored || !sameDraft(draft, saved)}
      busy={busy}
      notice={notice}
      onChange={(next) => {
        setDraft(next);
        setNotice(null);
      }}
      onSave={() => void save()}
      onRetry={() => {
        setLoad("loading");
        setAttempt((n) => n + 1);
      }}
      onReplace={() => {
        setSaved(PROPOSED);
        setDraft(PROPOSED);
        setStored(false);
        setNotice(null);
        setLoad("replacing");
      }}
    />
  );
}
