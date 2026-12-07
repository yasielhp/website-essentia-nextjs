"use client";

import { useEffect, useId, useReducer, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  getAgentFeedback,
  listAgentPlaygroundSessions,
  startAgentPlaygroundSession,
} from "@/actions/whatsapp-agent";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { getAccessToken } from "@/lib/client-session";
import {
  rerunBlock,
  rerunTarget,
} from "@/lib/whatsapp/agent/corrections-state";
import { promptInUse } from "@/lib/whatsapp/agent/editor-state";
import type { FeedbackListItem } from "@/lib/whatsapp/agent/feedback";
import {
  estimateRerun,
  exceedsBudget,
  IDLE_RUN,
  limitOf,
  needsConfirmation,
  planOf,
  RERUN_MAX_ITEMS,
  RERUN_MAX_TURNS,
  rerunReducer,
  runRerun,
  summaryOf,
  type Estimate,
  type RerunDeps,
  type RerunLimit,
  type RerunPlan,
} from "@/lib/whatsapp/agent/rerun";
import { formatUsd } from "@/lib/whatsapp/agent/screen-format";
import { ConfirmDialog } from "../../messages/email/confirm-dialog";
import { postAgentRoute } from "./calls";
import type { AgentEditor } from "./use-agent-editor";

type Prep =
  | { phase: "idle" }
  | { phase: "loading" }
  | { phase: "failed"; reason: "read" | "none" | "not_playground" }
  | {
      phase: "ready";
      plans: RerunPlan[];
      /** Chosen ratings that could not be replayed. */
      left: number;
      estimate: Estimate;
      limit: RerunLimit | null;
      overBudget: boolean;
      usesContact: boolean;
    };

const START_ID = "agent-rerun-start";
const BEGIN_ID = "agent-rerun-begin";

/**
 * «Repetir con el borrador»: the chosen conversations are run again against
 * the saved draft, one turn per request (see `rerun.ts` for why and for what
 * governs it), and shown side by side: the answer that was rated, the answer
 * now, and what was asked for. Before anything is spent the screen says how
 * many conversations and messages it is, and what it is expected to cost, and
 * above ten cents it asks to confirm. The person marks each result; the marks
 * live on this screen only. «Parar» stops after the call in flight.
 *
 * Nothing is sent to WhatsApp, no real conversation or booking is touched,
 * and the conversations this makes are the administrator's own test
 * conversations: what they cost counts against the day's cap like any other.
 */
export function RerunPanel({
  configured,
  editor,
  chosen,
  onResolve,
}: {
  configured: boolean;
  editor: AgentEditor;
  chosen: readonly FeedbackListItem[];
  /** Marks a correction resolved (the list follows); true when it landed. */
  onResolve: (id: string) => Promise<boolean>;
}) {
  const t = useTranslations("dashboard.whatsappAgent.corrections.rerun");
  const tErrors = useTranslations("dashboard.whatsappAgent.playground.errors");
  const locale = useDashboardLocale();
  const id = useId();
  const [prep, setPrep] = useState<Prep>({ phase: "idle" });
  const [run, dispatch] = useReducer(rerunReducer, IDLE_RUN);
  const [asking, setAsking] = useState(false);
  const [resolved, setResolved] = useState<ReadonlySet<string>>(new Set());
  const stopRequested = useRef(false);
  const running = run.phase === "running";

  // Leaving the page is «Parar»: a run is driven from this component, one
  // request at a time, and nobody would be watching what it spends. The call in
  // flight is finished; nothing more is begun.
  useEffect(
    () => () => {
      stopRequested.current = true;
    },
    [],
  );

  const block = rerunBlock({
    chosen,
    configured,
    busy: prep.phase === "loading",
    running,
  });
  const target = rerunTarget(editor.state);
  const inUse = promptInUse(editor.state.view, "draft");

  async function prepare() {
    if (block !== null) return;
    setPrep({ phase: "loading" });
    dispatch({ type: "clear" });
    try {
      const replies = await Promise.all(
        chosen.map((item) => getAgentFeedback(getAccessToken(), item.id)),
      );
      if (replies.some((reply) => !reply.ok)) {
        setPrep({ phase: "failed", reason: "read" });
        return;
      }
      const plans: RerunPlan[] = [];
      let left = 0;
      for (const reply of replies) {
        if (!reply.ok) continue;
        const built = planOf(reply.feedback);
        if (built.ok) plans.push(built.plan);
        else left++;
      }
      if (plans.length === 0) {
        setPrep({ phase: "failed", reason: "none" });
        return;
      }
      let budget: { spentCents: number; capCents: number } | null = null;
      try {
        const sessions = await listAgentPlaygroundSessions(getAccessToken());
        if (sessions.ok) budget = sessions.budget;
      } catch {
        // The estimate is still shown; only the warning about the day's cap is lost.
      }
      const estimate = estimateRerun(plans);
      setPrep({
        phase: "ready",
        plans,
        left,
        estimate,
        limit: limitOf(plans),
        overBudget: exceedsBudget(estimate, budget),
        usesContact: plans.some((plan) => plan.persona.kind === "contact"),
      });
    } catch {
      setPrep({ phase: "failed", reason: "read" });
    }
  }

  async function begin(plans: RerunPlan[]) {
    stopRequested.current = false;
    setPrep({ phase: "idle" });
    setResolved(new Set());
    const deps: RerunDeps = {
      start: (input) => startAgentPlaygroundSession(getAccessToken(), input),
      turn: (input) => postAgentRoute("turn", input),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      stopped: () => stopRequested.current,
    };
    await runRerun(deps, plans, dispatch);
  }

  const summary = summaryOf(run.items);
  const doneCount = run.items.filter(
    (item) => item.status === "done" || item.status === "failed",
  ).length;

  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="border-sand-200 flex flex-col gap-3 rounded-2xl border bg-white p-5"
    >
      <h3
        id={`${id}-heading`}
        className="text-petroleum-700 text-base font-medium"
      >
        {t("heading")}
      </h3>
      <p className="text-petroleum-400 text-sm">{t("help")}</p>
      <p className="text-petroleum-500 text-xs">
        {target === "draft" && inUse
          ? t("target.draft", { version: inUse.version })
          : target === "published" && inUse
            ? t("target.published", { version: inUse.version })
            : target === "seed"
              ? t("target.seed")
              : t("target.unknown")}
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <Button
          id={START_ID}
          variant="outline"
          disabled={block !== null}
          aria-describedby={block ? `${id}-block` : undefined}
          onClick={() => void prepare()}
        >
          {prep.phase === "loading" ? t("preparing") : t("button")}
        </Button>
        {running && (
          <Button
            variant="outline-danger"
            onClick={() => {
              stopRequested.current = true;
            }}
          >
            {t("stop")}
          </Button>
        )}
      </div>
      {block && block !== "busy" && (
        <p id={`${id}-block`} className="text-petroleum-400 text-xs">
          {t(`blocks.${block}`)}
        </p>
      )}

      {prep.phase === "failed" && (
        <p
          role="alert"
          className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {t(`prepFailed.${prep.reason}`)}
        </p>
      )}

      {prep.phase === "ready" && (
        <div className="border-sand-200 bg-sand-50 flex flex-col gap-3 rounded-xl border p-4 text-sm">
          <p className="text-petroleum-700 font-medium">
            {t("plan", {
              conversations: prep.estimate.conversations,
              turns: prep.estimate.turns,
            })}
          </p>
          <p className="text-petroleum-700">
            {t("estimate", { cost: formatUsd(prep.estimate.cents, locale) })}
          </p>
          {prep.left > 0 && (
            <p className="text-petroleum-500 text-xs">
              {t("left", { count: prep.left })}
            </p>
          )}
          {prep.usesContact && (
            <p className="rounded-lg bg-yellow-50 px-3 py-2 text-xs text-yellow-800">
              {t("usesContact")}
            </p>
          )}
          {prep.overBudget && (
            <p
              role="alert"
              className="rounded-lg bg-yellow-50 px-3 py-2 text-xs text-yellow-800"
            >
              {t("overBudget")}
            </p>
          )}
          {prep.limit && (
            <p role="alert" className="text-xs text-red-600">
              {t(`limit.${prep.limit}`, {
                items: RERUN_MAX_ITEMS,
                turns: RERUN_MAX_TURNS,
              })}
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <Button
              id={BEGIN_ID}
              disabled={prep.limit !== null}
              onClick={() =>
                needsConfirmation(prep.estimate)
                  ? setAsking(true)
                  : void begin(prep.plans)
              }
            >
              {t("begin")}
            </Button>
            <Button variant="ghost" onClick={() => setPrep({ phase: "idle" })}>
              {t("cancel")}
            </Button>
          </div>
          {asking && (
            <ConfirmDialog
              title={t("confirm.title", { count: prep.estimate.conversations })}
              body={t("confirm.body", {
                turns: prep.estimate.turns,
                cost: formatUsd(prep.estimate.cents, locale),
              })}
              note={prep.overBudget ? t("overBudget") : undefined}
              yesLabel={t("confirm.yes")}
              workingLabel={t("confirm.yes")}
              noLabel={t("confirm.no")}
              returnTo={BEGIN_ID}
              busy={false}
              onCancel={() => setAsking(false)}
              onConfirm={() => {
                setAsking(false);
                void begin(prep.plans);
              }}
            />
          )}
        </div>
      )}

      {run.items.length > 0 && (
        <div className="flex flex-col gap-4">
          <p
            role="status"
            aria-live="polite"
            className="text-petroleum-700 text-sm font-medium"
          >
            {running
              ? t("progress", { done: doneCount, total: run.items.length })
              : t("summary", {
                  ok: summary.ok,
                  notOk: summary.notOk,
                  unmarked: summary.unmarked,
                  failed: summary.failed,
                  skipped: summary.skipped,
                  cost: formatUsd(summary.costCents, locale),
                })}
          </p>
          {run.stoppedBy && (
            <p
              role="alert"
              className="rounded-xl bg-yellow-50 px-4 py-3 text-sm text-yellow-800"
            >
              {run.stoppedBy === "user"
                ? t("stoppedByYou")
                : t("stopped", { reason: tErrors(run.stoppedBy) })}
            </p>
          )}
          <p className="text-petroleum-400 text-xs">{t("marksNote")}</p>
          <ol className="flex flex-col gap-4">
            {run.items.map((item, index) => (
              <li
                key={item.plan.feedbackId}
                className="border-sand-200 flex flex-col gap-3 rounded-xl border p-4"
              >
                <p className="text-petroleum-400 text-xs">
                  {t("itemTitle", { n: index + 1 })}
                  {" · "}
                  {t(`status.${item.status}`)}
                  {item.status === "failed" && item.error
                    ? `: ${tErrors(item.error)}`
                    : ""}
                </p>
                <p className="text-petroleum-500 text-xs break-words whitespace-pre-wrap">
                  <span className="font-medium">{t("clientSaid")}</span>{" "}
                  {item.plan.clientTurns.at(-1)}
                </p>
                <div className="grid gap-3 md:grid-cols-3">
                  <Column
                    title={t("previous")}
                    text={item.plan.previousAnswer}
                  />
                  <Column
                    title={t("now")}
                    text={item.newAnswer}
                    empty={
                      item.status === "running"
                        ? t("waiting")
                        : item.status === "queued"
                          ? t("queued")
                          : t("noAnswer")
                    }
                    strong
                  />
                  <Column
                    title={t("expected")}
                    text={item.plan.expectedText}
                    empty={t("wasRight")}
                  />
                </div>
                {item.status === "done" && (
                  <div className="flex flex-wrap items-center gap-2">
                    <div
                      role="group"
                      aria-label={t("markGroup")}
                      className="flex gap-2"
                    >
                      {(["ok", "not_ok"] as const).map((mark) => (
                        <Button
                          key={mark}
                          size="sm"
                          variant={item.mark === mark ? "solid" : "outline"}
                          aria-pressed={item.mark === mark}
                          onClick={() =>
                            dispatch({
                              type: "mark",
                              index,
                              mark: item.mark === mark ? null : mark,
                            })
                          }
                        >
                          {t(`mark.${mark}`)}
                        </Button>
                      ))}
                    </div>
                    {item.mark === "ok" &&
                      item.plan.rating === "bad" &&
                      !resolved.has(item.plan.feedbackId) && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            if (await onResolve(item.plan.feedbackId)) {
                              setResolved((current) =>
                                new Set(current).add(item.plan.feedbackId),
                              );
                            }
                          }}
                        >
                          {t("resolveIt")}
                        </Button>
                      )}
                    {resolved.has(item.plan.feedbackId) && (
                      <span className="text-xs text-green-800">
                        {t("resolvedIt")}
                      </span>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ol>
          {!running && (
            <div>
              <Button
                variant="ghost"
                onClick={() => dispatch({ type: "clear" })}
              >
                {t("close")}
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Column({
  title,
  text,
  empty,
  strong = false,
}: {
  title: string;
  text: string | null;
  empty?: string;
  strong?: boolean;
}) {
  return (
    <div
      className={`flex flex-col gap-1 rounded-lg p-3 ${
        strong ? "bg-petroleum-50/50" : "bg-sand-50"
      }`}
    >
      <p className="text-petroleum-500 text-xs font-medium">{title}</p>
      {text ? (
        <p className="text-petroleum-700 text-sm break-words whitespace-pre-wrap">
          {text}
        </p>
      ) : (
        <p className="text-petroleum-400 text-xs italic">{empty}</p>
      )}
    </div>
  );
}
