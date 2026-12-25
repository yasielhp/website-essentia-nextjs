"use client";

import { useCallback, useEffect, useId, useReducer, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { LocaleTabs } from "@/components/dashboard/locale-tabs";
import { LoadFailed } from "@/components/dashboard/load-failed";
import { CardSkeleton } from "@/components/dashboard/skeletons";
import {
  listAgentFeedback,
  resolveAgentFeedback,
} from "@/actions/whatsapp-agent";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { getAccessToken } from "@/lib/client-session";
import {
  chosen as chosenOf,
  DEFAULT_FILTERS,
  INITIAL_LIST,
  listInput,
  listReducer,
  matchesFilters,
  MAX_SELECTED,
  pruneSelection,
  RATING_FILTERS,
  STATUS_FILTERS,
  suggestBlock,
  suggestLeavesPromptStale,
  suggestTone,
  toggleSelection,
  type RatingFilter,
  type StatusFilter,
  type SuggestNoticeKey,
} from "@/lib/whatsapp/agent/corrections-state";
import { diffLines } from "@/lib/whatsapp/agent/prompt-diff";
import { parseSuggestResponse } from "@/lib/whatsapp/agent/route-client";
import { formatUsd } from "@/lib/whatsapp/agent/screen-format";
import { postAgentRoute } from "./calls";
import { CorrectionCard } from "./correction-card";
import { DiffView } from "./diff-view";
import { RerunPanel } from "./rerun-panel";
import { notifyError, notifySuccess } from "@/lib/feedback";
import type { AgentEditor } from "./use-agent-editor";

type SuggestState =
  | { phase: "idle" }
  | { phase: "running" }
  | {
      phase: "done";
      summary: string;
      previousBody: string;
      body: string;
      version: number;
      corrections: number;
      costCents: number;
    }
  | { phase: "failed"; key: SuggestNoticeKey; costCents: number | null };

/**
 * The «Correcciones» screen: the ratings the team gave to the agent's answers,
 * with what each should have said. They are read, filtered, resolved or
 * dismissed by hand, and chosen for the two things that use them:
 *
 * - «Sugerir un cambio»: the model reads the saved prompt and the chosen
 *   corrections and proposes a new text, saved ONLY as a draft (the old draft
 *   goes to the history) and shown here with its differences. It never
 *   publishes and never touches the fixed limits.
 * - «Repetir con el borrador»: the saved conversations are run again against
 *   the saved draft and compared side by side.
 *
 * A correction never reaches the prompt without a person reading it.
 */
export function CorrectionsPanel({
  configured,
  editor,
  onShowEditor,
}: {
  configured: boolean;
  editor: AgentEditor;
  /** Brings the prompt editor into view (the draft that was just proposed is there). */
  onShowEditor: () => void;
}) {
  const t = useTranslations("dashboard.whatsappAgent.corrections");
  const tToasts = useTranslations("dashboard.toasts");
  const tSuggest = useTranslations(
    "dashboard.whatsappAgent.corrections.suggest",
  );
  const locale = useDashboardLocale();
  const id = useId();
  const [list, dispatchList] = useReducer(listReducer, INITIAL_LIST);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [suggest, setSuggest] = useState<SuggestState>({ phase: "idle" });

  const { filters } = list;
  useEffect(() => {
    let cancelled = false;
    void listAgentFeedback(getAccessToken(), listInput(filters))
      .then((reply) => {
        if (cancelled) return;
        if (reply.ok) {
          dispatchList({
            type: "loaded",
            filters,
            items: reply.items,
            nextBefore: reply.nextBefore,
          });
          // What the new list no longer holds is no longer chosen.
          setSelected((current) => pruneSelection(current, reply.items));
        } else {
          dispatchList({ type: "failed", filters });
        }
      })
      .catch(() => {
        if (!cancelled) dispatchList({ type: "failed", filters });
      });
    return () => {
      cancelled = true;
    };
  }, [filters, attempt]);

  async function loadMore() {
    if (!list.nextBefore || list.more === "loading") return;
    dispatchList({ type: "moreStart" });
    try {
      const reply = await listAgentFeedback(
        getAccessToken(),
        listInput(filters, list.nextBefore),
      );
      dispatchList(
        reply.ok
          ? {
              type: "moreLoaded",
              filters,
              items: reply.items,
              nextBefore: reply.nextBefore,
            }
          : { type: "moreFailed", filters },
      );
    } catch {
      dispatchList({ type: "moreFailed", filters });
    }
  }

  const chosen = chosenOf(selected, list.items);
  const block = suggestBlock({
    chosen,
    editor: editor.state,
    configured,
    busy: suggest.phase === "running",
  });

  const resolve = useCallback(
    async (itemId: string): Promise<boolean> => {
      try {
        const reply = await resolveAgentFeedback(getAccessToken(), itemId);
        if (reply.ok) {
          notifySuccess(tToasts("correctionUpdated"));
          dispatchList({ type: "statusChanged", summary: reply.feedback });
          if (!matchesFilters(reply.feedback, filters)) {
            setSelected((current) =>
              current.filter((other) => other !== itemId),
            );
          }
        } else notifyError(tToasts("actionFailed"));
        return reply.ok;
      } catch {
        notifyError(tToasts("actionFailed"));
        return false;
      }
    },
    [filters, tToasts],
  );

  async function suggestChange() {
    if (block !== null || !editor.state.view) return;
    setSuggest({ phase: "running" });
    const raw = await postAgentRoute("suggest", {
      feedbackIds: chosen.map((item) => item.id),
      expected: editor.state.view.expected,
    });
    const outcome =
      raw === null ? { kind: "unknown" as const } : parseSuggestResponse(raw);
    if (outcome.kind === "ok") {
      // The proposal is the draft now: the editor takes the prompt as it is,
      // unless somebody typed in it while the model worked (the reducer
      // decides, on the state as it is now).
      editor.dispatch({ type: "refreshed", view: outcome.view });
      setSuggest({
        phase: "done",
        summary: outcome.summary,
        previousBody: outcome.previousBody,
        body: outcome.view.working.body,
        version: outcome.view.working.version,
        corrections: outcome.corrections,
        costCents: outcome.usage.costCents,
      });
      return;
    }
    const key: SuggestNoticeKey =
      outcome.kind === "unknown" ? "unknown" : outcome.error;
    // The prompt may have changed under the editor, or the proposal may have
    // landed without an answer: read it again. What was typed meanwhile is
    // never thrown away by it.
    if (suggestLeavesPromptStale(key)) editor.refresh();
    setSuggest({
      phase: "failed",
      key,
      costCents:
        outcome.kind === "failed" ? (outcome.usage?.costCents ?? null) : null,
    });
  }

  const statusName = (value: StatusFilter) => t(`filters.status.${value}`);
  const ratingName = (value: RatingFilter) => t(`filters.rating.${value}`);

  return (
    <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-5">
      <div>
        <h2
          id={`${id}-heading`}
          className="font-display text-petroleum-700 text-xl"
        >
          {t("heading")}
        </h2>
        <p className="text-petroleum-400 mt-1 max-w-3xl text-sm">
          {t("intro")}
        </p>
      </div>

      <div className="flex flex-wrap gap-x-8 gap-y-3">
        <LocaleTabs
          id={`${id}-status`}
          label={t("filters.statusLabel")}
          locales={STATUS_FILTERS}
          active={filters.status}
          onChange={(status) =>
            dispatchList({ type: "filters", filters: { ...filters, status } })
          }
          nameOf={statusName}
        />
        <LocaleTabs
          id={`${id}-rating`}
          label={t("filters.ratingLabel")}
          locales={RATING_FILTERS}
          active={filters.rating}
          onChange={(rating) =>
            dispatchList({ type: "filters", filters: { ...filters, rating } })
          }
          nameOf={ratingName}
        />
      </div>

      <div className="border-sand-200 bg-sand-50 flex flex-col gap-3 rounded-2xl border p-4">
        <p
          className="text-petroleum-700 text-sm font-medium"
          aria-live="polite"
        >
          {t("selection.count", { count: selected.length, max: MAX_SELECTED })}
          {selected.length > 0 && (
            <>
              {" · "}
              <button
                type="button"
                onClick={() => setSelected([])}
                className="text-petroleum-500 focus-visible:ring-petroleum-500 rounded font-normal underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:outline-none"
              >
                {t("selection.clear")}
              </button>
            </>
          )}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            disabled={block !== null}
            aria-describedby={
              block && block !== "busy" ? `${id}-suggest-block` : undefined
            }
            onClick={() => void suggestChange()}
          >
            {suggest.phase === "running"
              ? tSuggest("working")
              : tSuggest("button")}
          </Button>
        </div>
        <p className="text-petroleum-400 text-xs">{tSuggest("help")}</p>
        {block && block !== "busy" && (
          <p id={`${id}-suggest-block`} className="text-petroleum-500 text-xs">
            {tSuggest(`blocks.${block}`)}
          </p>
        )}
      </div>

      {suggest.phase === "running" && (
        <p role="status" className="text-petroleum-500 text-sm">
          {tSuggest("working")}
        </p>
      )}
      {suggest.phase === "failed" && (
        <p
          role="alert"
          className={`rounded-xl px-4 py-3 text-sm ${
            suggestTone(suggest.key) === "warning"
              ? "bg-yellow-50 text-yellow-800"
              : "bg-red-50 text-red-700"
          }`}
        >
          {tSuggest(`errors.${suggest.key}`)}
          {suggest.costCents !== null &&
            suggest.costCents > 0 &&
            ` ${tSuggest("cost", { cost: formatUsd(suggest.costCents, locale) })}`}
        </p>
      )}
      {suggest.phase === "done" && (
        <div
          role="status"
          className="border-sand-200 flex flex-col gap-3 rounded-2xl border bg-white p-5"
        >
          <h3 className="text-petroleum-700 text-base font-medium">
            {tSuggest("result.title")}
          </h3>
          <p className="rounded-xl bg-green-50 px-4 py-3 text-sm text-green-800">
            {tSuggest("result.saved", {
              version: suggest.version,
              count: suggest.corrections,
            })}
          </p>
          <div>
            <p className="text-petroleum-500 text-xs font-medium">
              {tSuggest("result.summaryHeading")}
            </p>
            <p className="text-petroleum-700 text-sm break-words whitespace-pre-wrap">
              {suggest.summary || tSuggest("result.noSummary")}
            </p>
          </div>
          <div>
            <p className="text-petroleum-500 mb-1 text-xs font-medium">
              {tSuggest("result.diffHeading")}
            </p>
            <DiffView diff={diffLines(suggest.previousBody, suggest.body)} />
          </div>
          <p className="text-petroleum-400 text-xs">
            {tSuggest("cost", { cost: formatUsd(suggest.costCents, locale) })}
          </p>
          <div className="flex flex-wrap gap-3">
            <Button onClick={onShowEditor}>{tSuggest("result.open")}</Button>
            <Button
              variant="ghost"
              onClick={() => setSuggest({ phase: "idle" })}
            >
              {tSuggest("result.dismiss")}
            </Button>
          </div>
        </div>
      )}

      <RerunPanel
        configured={configured}
        editor={editor}
        chosen={chosen}
        onResolve={resolve}
      />

      {list.phase === "loading" && (
        <div role="status" aria-label={t("loading")}>
          <CardSkeleton lines={4} />
        </div>
      )}
      {list.phase === "failed" && (
        <LoadFailed
          className="py-10"
          onRetry={() => {
            dispatchList({ type: "retry" });
            setAttempt((n) => n + 1);
          }}
        />
      )}
      {list.phase === "ready" && list.items.length === 0 && (
        <p className="text-petroleum-400 py-6 text-center text-sm">
          {filters.status === DEFAULT_FILTERS.status &&
          filters.rating === DEFAULT_FILTERS.rating
            ? t("emptyDefault")
            : t("empty")}
        </p>
      )}
      {list.phase === "ready" && list.items.length > 0 && (
        <ul className="flex flex-col gap-3">
          {list.items.map((item) => (
            <CorrectionCard
              key={item.id}
              item={item}
              selected={selected.includes(item.id)}
              selectable={selected.length < MAX_SELECTED}
              onToggle={(itemId) =>
                setSelected((current) => toggleSelection(current, itemId))
              }
              onStatusChanged={(summary) => {
                dispatchList({ type: "statusChanged", summary });
                // A correction that left this list is no longer chosen.
                if (!matchesFilters(summary, filters)) {
                  setSelected((current) =>
                    current.filter((other) => other !== summary.id),
                  );
                }
              }}
            />
          ))}
        </ul>
      )}
      {list.phase === "ready" && list.nextBefore && (
        <div className="flex flex-col items-center gap-2">
          <Button
            variant="outline"
            disabled={list.more === "loading"}
            onClick={() => void loadMore()}
          >
            {list.more === "loading" ? t("loadingMore") : t("loadMore")}
          </Button>
          {list.more === "failed" && (
            <p role="alert" className="text-xs text-red-600">
              {t("moreFailed")}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
