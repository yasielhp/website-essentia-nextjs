"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  dismissAgentFeedback,
  getAgentFeedback,
  reopenAgentFeedback,
  resolveAgentFeedback,
} from "@/actions/whatsapp-agent";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { getAccessToken } from "@/lib/client-session";
import type {
  FeedbackDetail,
  FeedbackListItem,
  FeedbackSummary,
} from "@/lib/whatsapp/agent/feedback";
import { clip, formatStamp } from "@/lib/whatsapp/agent/screen-format";
import { notifySuccess } from "@/lib/feedback";
import type {
  FeedbackStatus,
  TranscriptEntry,
} from "@/lib/whatsapp/agent/types";
import { LinesSkeleton } from "@/components/dashboard/skeletons";

type Conversation =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "failed" }
  | { state: "ready"; lines: TranscriptEntry[] };

const ACTION: Record<
  "resolved" | "dismissed" | "open",
  (
    token: string | null,
    id: string,
  ) => Promise<
    { ok: true; feedback: FeedbackSummary } | { ok: false; error: string }
  >
> = {
  resolved: resolveAgentFeedback,
  dismissed: dismissAgentFeedback,
  open: reopenAgentFeedback,
};

/** The names of the tools an answer used, which is all of its trace this screen needs. */
function toolNames(line: TranscriptEntry): string[] {
  if (line.role !== "agent") return [];
  const calls = line.trace?.toolCalls;
  return Array.isArray(calls)
    ? [...new Set(calls.map((call) => call.name).filter(Boolean))]
    : [];
}

/**
 * One rating in the list of corrections: the exchange it is about (what the
 * client wrote, what the agent answered), what should have been said, the
 * state it is in and the way to change it, and the conversation up to that
 * message, read when it is asked for. Everything shown came from people and
 * from the model, and is drawn as TEXT.
 *
 * A correction is never applied by this screen: it is read, chosen for a
 * suggestion or a repetition, and marked resolved by a person once the prompt
 * was edited for it.
 */
export function CorrectionCard({
  item,
  selected,
  selectable,
  onToggle,
  onStatusChanged,
}: {
  item: FeedbackListItem;
  selected: boolean;
  /** False when the choice is full and this one is not in it. */
  selectable: boolean;
  onToggle: (id: string) => void;
  onStatusChanged: (summary: FeedbackSummary) => void;
}) {
  const t = useTranslations("dashboard.whatsappAgent.corrections.item");
  const tToasts = useTranslations("dashboard.toasts");
  const locale = useDashboardLocale();
  const id = useId();
  const [conversation, setConversation] = useState<Conversation>({
    state: "idle",
  });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<FeedbackStatus | null>(null);
  const [failed, setFailed] = useState(false);

  async function toggleConversation() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    if (conversation.state === "ready") return;
    setConversation({ state: "loading" });
    try {
      const reply = await getAgentFeedback(getAccessToken(), item.id);
      setConversation(
        reply.ok
          ? {
              state: "ready",
              lines: (reply.feedback as FeedbackDetail).context.transcript,
            }
          : { state: "failed" },
      );
    } catch {
      setConversation({ state: "failed" });
    }
  }

  async function changeStatus(status: "resolved" | "dismissed" | "open") {
    if (busy) return;
    setBusy(status);
    setFailed(false);
    try {
      const reply = await ACTION[status](getAccessToken(), item.id);
      if (reply.ok) {
        notifySuccess(tToasts("correctionUpdated"));
        onStatusChanged(reply.feedback);
      } else setFailed(true);
    } catch {
      setFailed(true);
    }
    setBusy(null);
  }

  return (
    <li
      className={`flex gap-3 rounded-2xl border p-4 ${
        selected
          ? "border-petroleum-500 bg-petroleum-50/40"
          : "border-sand-200 bg-white"
      }`}
    >
      <input
        id={`${id}-select`}
        type="checkbox"
        checked={selected}
        disabled={!selected && !selectable}
        onChange={() => onToggle(item.id)}
        aria-label={t("select")}
        className="accent-petroleum-700 mt-1 size-5 shrink-0"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="text-petroleum-400 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span
            className={`rounded-full px-2 py-0.5 font-medium ${
              item.rating === "bad"
                ? "bg-red-100 text-red-700"
                : "bg-green-100 text-green-800"
            }`}
          >
            {t(`rating.${item.rating}`)}
          </span>
          <span
            className={`rounded-full px-2 py-0.5 font-medium ${
              item.status === "open"
                ? "bg-yellow-100 text-yellow-800"
                : "bg-sand-100 text-petroleum-500"
            }`}
          >
            {t(`status.${item.status}`)}
          </span>
          <span>{t("version", { version: item.promptVersion })}</span>
          <span>{formatStamp(item.createdAt, locale)}</span>
          <span>{item.mine ? t("mine") : t("other")}</span>
          {item.reason && <span>{t(`reasons.${item.reason}`)}</span>}
        </div>

        {item.clientText && (
          <div>
            <p className="text-petroleum-400 text-xs">{t("clientSaid")}</p>
            <p className="text-petroleum-700 text-sm break-words whitespace-pre-wrap">
              {clip(item.clientText, 500)}
            </p>
          </div>
        )}
        {item.agentText && (
          <div>
            <p className="text-petroleum-400 text-xs">{t("agentSaid")}</p>
            <p className="text-petroleum-700 border-sand-200 border-l-2 pl-3 text-sm break-words whitespace-pre-wrap">
              {clip(item.agentText, 1000)}
            </p>
          </div>
        )}
        {item.expectedText && (
          <div>
            <p className="text-xs font-medium text-green-800">
              {t("shouldSay")}
            </p>
            <p className="border-l-2 border-green-300 pl-3 text-sm break-words whitespace-pre-wrap text-green-800">
              {clip(item.expectedText, 2000)}
            </p>
          </div>
        )}
        {item.note && (
          <p className="text-petroleum-500 text-xs">
            <span className="font-medium">{t("note")}</span>{" "}
            {clip(item.note, 500)}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={open}
            onClick={() => void toggleConversation()}
          >
            {open ? t("hideConversation") : t("showConversation")}
          </Button>
          {item.status !== "resolved" && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy !== null}
              onClick={() => void changeStatus("resolved")}
            >
              {t("resolve")}
            </Button>
          )}
          {item.status !== "dismissed" && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy !== null}
              onClick={() => void changeStatus("dismissed")}
            >
              {t("dismiss")}
            </Button>
          )}
          {item.status !== "open" && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy !== null}
              onClick={() => void changeStatus("open")}
            >
              {t("reopen")}
            </Button>
          )}
        </div>
        {failed && (
          <p role="alert" className="text-xs text-red-600">
            {t("statusFailed")}
          </p>
        )}

        {open && (
          <div className="border-sand-200 bg-sand-50 flex flex-col gap-2 rounded-xl border p-3 text-sm">
            {conversation.state === "loading" && (
              <LinesSkeleton lines={3} label={t("loadingConversation")} />
            )}
            {conversation.state === "failed" && (
              <p role="alert" className="text-xs text-red-600">
                {t("conversationFailed")}
              </p>
            )}
            {conversation.state === "ready" &&
              conversation.lines.map((line) => (
                <div key={line.index}>
                  <p className="text-petroleum-400 text-xs">
                    {line.role === "client"
                      ? t("roles.client")
                      : t("roles.agent")}
                    {toolNames(line).length > 0 &&
                      ` · ${t("tools", { names: toolNames(line).join(", ") })}`}
                  </p>
                  <p className="text-petroleum-700 break-words whitespace-pre-wrap">
                    {line.text}
                  </p>
                </div>
              ))}
          </div>
        )}
      </div>
    </li>
  );
}
