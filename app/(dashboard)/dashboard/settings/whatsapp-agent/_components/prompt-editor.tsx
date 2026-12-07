"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { LoadFailed } from "@/components/dashboard/load-failed";
import { CardSkeleton } from "@/components/dashboard/skeletons";
import { INPUT_CLASS } from "@/constants/form-styles";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import {
  canPublish,
  canRestore,
  canSave,
  checkBody,
  checkNoteText,
  EDITOR_BODY_MAX,
  EDITOR_NOTE_MAX,
  isDirty,
  isUnsavedSeed,
  publishSummary,
  restoreWarning,
  savedDraft,
} from "@/lib/whatsapp/agent/editor-state";
import { LIMIT_RULES, LIMITS_HEADING } from "@/lib/whatsapp/agent/limits";
import { diffLines } from "@/lib/whatsapp/agent/prompt-diff";
import { countChars } from "@/lib/whatsapp/agent/rating-state";
import { ConfirmDialog } from "../../messages/email/confirm-dialog";
import { DiffView } from "./diff-view";
import { HistoryPanel } from "./history-panel";
import type { AgentEditor } from "./use-agent-editor";

const PUBLISH_ID = "agent-publish-button";

/**
 * The left pane: the editable prompt of the agent. The fixed limits are shown
 * above it, read-only and folded away, so what sits UNDER whatever is typed is
 * in sight (they live in code and are put before this text always: nothing
 * written here can remove or contradict them).
 *
 * «Guardar borrador» saves what is in the box; «Publicar» puts the SAVED draft
 * live, after a question that says what changes; the history shows every
 * version with what restoring it would change, and restoring asks first. A
 * prompt that changed elsewhere (another tab, another person) stops every
 * write: the banner offers to read it again keeping the text typed, or
 * discarding it. What each button may do and what each answer means is
 * `editor-state.ts`'s; this draws it.
 */
export function PromptEditor({ editor }: { editor: AgentEditor }) {
  const t = useTranslations("dashboard.whatsappAgent.editor");
  const tHistory = useTranslations("dashboard.whatsappAgent.history");
  const locale = useDashboardLocale();
  const id = useId();
  const { state, dispatch } = editor;
  const [showHistory, setShowHistory] = useState(false);
  const [askPublish, setAskPublish] = useState(false);
  const [askRestore, setAskRestore] = useState<{
    version: number;
    returnTo: string;
  } | null>(null);

  if (state.phase === "loading") {
    return (
      <div role="status" aria-label={t("loading")}>
        <CardSkeleton lines={6} />
      </div>
    );
  }
  if (state.phase === "failed" || !state.view) {
    return <LoadFailed onRetry={editor.retry} className="py-12" />;
  }

  const { view } = state;
  const dirty = isDirty(state);
  const draft = savedDraft(view);
  const body = checkBody(state.text);
  const note = checkNoteText(state.note);
  const summary = publishSummary(view);
  const bodyProblem =
    !body.ok && (body.problem !== "empty" || dirty) ? body.problem : null;
  const noteProblem = !note.ok ? note.problem : null;
  const busy = state.busy !== null;
  const warning = restoreWarning(state);
  const publishChanges =
    draft && view.published ? diffLines(view.published.body, draft.body) : null;

  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="border-sand-200 flex min-w-0 flex-col gap-4 rounded-2xl border bg-white p-6"
    >
      <div>
        <h2
          id={`${id}-heading`}
          className="font-display text-petroleum-700 text-xl"
        >
          {t("heading")}
        </h2>
        <p className="text-petroleum-400 mt-1 text-sm">{t("intro")}</p>
      </div>

      <ul className="flex flex-wrap gap-2 text-xs font-medium">
        <li
          className={`rounded-full px-2.5 py-0.5 ${
            view.published
              ? "bg-green-100 text-green-800"
              : "bg-sand-100 text-petroleum-500"
          }`}
        >
          {view.published
            ? t("status.published", { version: view.published.version })
            : t("status.nothingPublished")}
        </li>
        <li
          className={`rounded-full px-2.5 py-0.5 ${
            draft
              ? "bg-yellow-100 text-yellow-800"
              : "bg-sand-100 text-petroleum-500"
          }`}
        >
          {draft
            ? t("status.draft", { version: draft.version })
            : isUnsavedSeed(view)
              ? t("status.seed")
              : t("status.noDraft")}
        </li>
      </ul>

      {isUnsavedSeed(view) && (
        <p
          role="note"
          className="rounded-xl bg-yellow-50 px-4 py-3 text-sm text-yellow-800"
        >
          {t("seedNotice")}
        </p>
      )}

      <details className="border-sand-200 bg-sand-50 rounded-xl border px-4 py-3 text-sm">
        <summary className="text-petroleum-700 cursor-pointer font-medium">
          {t("limits.summary")}
        </summary>
        <p className="text-petroleum-500 mt-2 text-xs">{t("limits.intro")}</p>
        <p className="text-petroleum-700 mt-3 text-xs font-medium">
          {LIMITS_HEADING[locale]}
        </p>
        <ol className="text-petroleum-500 mt-1 flex list-decimal flex-col gap-1.5 pl-5 text-xs">
          {LIMIT_RULES.map((rule) => (
            <li key={rule.id}>{rule[locale]}</li>
          ))}
        </ol>
      </details>

      {state.stale && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl bg-yellow-50 px-4 py-3 text-sm text-yellow-800"
        >
          <p>{t("stale.text")}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => editor.reload(true)}>
              {t("stale.keep")}
            </Button>
            <Button variant="outline" onClick={() => editor.reload(false)}>
              {t("stale.discard")}
            </Button>
          </div>
        </div>
      )}

      {state.notice && (
        <p
          role={state.notice.tone === "success" ? "status" : "alert"}
          className={`rounded-xl px-4 py-3 text-sm ${
            state.notice.tone === "success"
              ? "bg-green-50 text-green-800"
              : state.notice.tone === "warning"
                ? "bg-yellow-50 text-yellow-800"
                : "bg-red-50 text-red-700"
          }`}
        >
          {t(`notices.${state.notice.key}`)}
        </p>
      )}

      <div className="flex flex-col gap-1.5">
        <label
          htmlFor={`${id}-body`}
          className="text-petroleum-500 text-xs font-medium"
        >
          {t("body.label")}
        </label>
        <textarea
          id={`${id}-body`}
          rows={18}
          value={state.text}
          disabled={busy}
          spellCheck
          aria-invalid={bodyProblem ? true : undefined}
          aria-describedby={`${id}-count${bodyProblem ? ` ${id}-body-problem` : ""}`}
          onChange={(event) =>
            dispatch({ type: "edit", text: event.target.value })
          }
          className={`${INPUT_CLASS} min-h-80 resize-y font-mono text-[13px] leading-relaxed aria-[invalid=true]:border-red-400`}
        />
        <div className="flex items-start justify-between gap-3 text-xs">
          <p
            id={`${id}-body-problem`}
            role={bodyProblem ? "alert" : undefined}
            className="text-red-600"
          >
            {bodyProblem
              ? t(
                  `notices.${
                    bodyProblem === "empty"
                      ? "bodyEmpty"
                      : bodyProblem === "too_long"
                        ? "bodyTooLong"
                        : "bodyCharacters"
                  }`,
                )
              : ""}
          </p>
          <p
            id={`${id}-count`}
            className={`shrink-0 ${
              countChars(state.text) > EDITOR_BODY_MAX
                ? "text-red-600"
                : "text-petroleum-400"
            }`}
          >
            {t("body.counter", {
              count: countChars(state.text),
              max: EDITOR_BODY_MAX,
            })}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <label
          htmlFor={`${id}-note`}
          className="text-petroleum-500 text-xs font-medium"
        >
          {t("note.label")}
        </label>
        <input
          id={`${id}-note`}
          type="text"
          value={state.note}
          disabled={busy}
          maxLength={EDITOR_NOTE_MAX + 50}
          aria-invalid={noteProblem ? true : undefined}
          aria-describedby={noteProblem ? `${id}-note-problem` : undefined}
          onChange={(event) =>
            dispatch({ type: "edit", note: event.target.value })
          }
          onKeyDown={(event) => {
            // A one-line box never submits anything on Enter.
            if (event.key === "Enter") event.preventDefault();
          }}
          className={`${INPUT_CLASS} aria-[invalid=true]:border-red-400`}
        />
        {noteProblem && (
          <p
            id={`${id}-note-problem`}
            role="alert"
            className="text-xs text-red-600"
          >
            {t(
              `notices.${noteProblem === "too_long" ? "noteTooLong" : "noteCharacters"}`,
            )}
          </p>
        )}
      </div>

      {dirty && (
        <p
          role="status"
          className="rounded-xl bg-yellow-50 px-4 py-3 text-sm text-yellow-800"
        >
          {t("dirty")}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={!canSave(state)} onClick={() => void editor.save()}>
          {state.busy === "save" ? t("actions.saving") : t("actions.save")}
        </Button>
        <Button
          id={PUBLISH_ID}
          variant="outline"
          disabled={!canPublish(state)}
          onClick={() => setAskPublish(true)}
        >
          {state.busy === "publish"
            ? t("actions.publishing")
            : t("actions.publish")}
        </Button>
        <Button
          variant="ghost"
          aria-expanded={showHistory}
          onClick={() => setShowHistory((open) => !open)}
        >
          {showHistory ? t("actions.hideHistory") : t("actions.history")}
        </Button>
      </div>
      {!draft && !isUnsavedSeed(view) && (
        <p className="text-petroleum-400 -mt-2 text-xs">
          {t("publishNeedsDraft")}
        </p>
      )}
      {draft && dirty && (
        <p className="text-petroleum-400 -mt-2 text-xs">
          {t("publishNeedsSaved")}
        </p>
      )}

      {publishChanges && publishChanges.added + publishChanges.removed > 0 && (
        <details className="text-sm">
          <summary className="text-petroleum-700 cursor-pointer font-medium">
            {t("publishDiff", {
              added: publishChanges.added,
              removed: publishChanges.removed,
            })}
          </summary>
          <div className="mt-2">
            <DiffView diff={publishChanges} />
          </div>
        </details>
      )}

      {showHistory && (
        <div className="flex flex-col gap-3">
          <h3 className="text-petroleum-700 text-sm font-medium">
            {tHistory("heading")}
          </h3>
          <HistoryPanel
            view={view}
            canRestore={canRestore(state)}
            onRestore={(version, returnTo) =>
              setAskRestore({ version, returnTo })
            }
          />
        </div>
      )}

      {askPublish && (
        <ConfirmDialog
          title={t("publishDialog.title")}
          body={
            summary?.hasLive
              ? t("publishDialog.changes", {
                  added: summary.added,
                  removed: summary.removed,
                })
              : t("publishDialog.first")
          }
          note={t("publishDialog.note")}
          yesLabel={t("publishDialog.yes")}
          workingLabel={t("publishDialog.working")}
          noLabel={t("publishDialog.no")}
          returnTo={PUBLISH_ID}
          busy={false}
          onCancel={() => setAskPublish(false)}
          onConfirm={() => {
            setAskPublish(false);
            void editor.publish();
          }}
        />
      )}

      {askRestore && (
        <ConfirmDialog
          title={tHistory("restoreDialog.title", {
            version: askRestore.version,
          })}
          body={[
            tHistory("restoreDialog.body"),
            warning.archivesDraft ? tHistory("restoreDialog.archives") : "",
          ]
            .filter(Boolean)
            .join(" ")}
          note={
            warning.losesEdits ? tHistory("restoreDialog.loses") : undefined
          }
          yesLabel={tHistory("restoreDialog.yes")}
          workingLabel={tHistory("restoreDialog.working")}
          noLabel={tHistory("restoreDialog.no")}
          returnTo={askRestore.returnTo}
          busy={false}
          onCancel={() => setAskRestore(null)}
          onConfirm={() => {
            const { version } = askRestore;
            setAskRestore(null);
            void editor.restore(version);
          }}
        />
      )}
    </section>
  );
}
