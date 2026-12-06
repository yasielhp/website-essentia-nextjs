"use client";

import { useTranslations } from "next-intl";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { describeTrace, formatUsd } from "@/lib/whatsapp/agent/screen-format";
import type { TurnTrace } from "@/lib/whatsapp/agent/types";

/**
 * «Qué ha hecho»: under each answer of the agent, what it did to write it.
 * The tools it called with what it asked and what they answered, the tokens
 * and the cost of the turn, and whether it would have handed the conversation
 * to a person. Everything here came from the model or from a database, and is
 * drawn as TEXT (`<pre>` with text nodes), never as HTML.
 */
export function TraceDetails({
  trace,
  /** The disclosure of a turn that failed says what it did before it did. */
  failed = false,
}: {
  trace: TurnTrace;
  failed?: boolean;
}) {
  const t = useTranslations("dashboard.whatsappAgent.playground.trace");
  const locale = useDashboardLocale();
  const view = describeTrace(trace);

  return (
    <details className="group text-xs">
      <summary className="text-petroleum-500 focus-visible:ring-petroleum-500 inline-flex cursor-pointer items-center rounded px-1 py-0.5 select-none hover:underline focus-visible:ring-2 focus-visible:outline-none">
        {failed ? t("summaryFailed") : t("summary")}
      </summary>
      <div className="border-sand-200 bg-sand-50 mt-2 flex flex-col gap-3 rounded-xl border p-3">
        {view.handoffReason !== null && (
          <p className="rounded-lg bg-yellow-50 px-3 py-2 text-yellow-800">
            {t("handoff", { reason: view.handoffReason })}
          </p>
        )}

        <div>
          <p className="text-petroleum-700 font-medium">{t("tools")}</p>
          {view.tools.length === 0 ? (
            <p className="text-petroleum-400 mt-1">{t("noTools")}</p>
          ) : (
            <ol className="mt-1 flex flex-col gap-2">
              {view.tools.map((tool) => (
                <li key={tool.id} className="flex flex-col gap-1">
                  <p className="text-petroleum-700 font-mono font-medium">
                    {tool.name}
                    <span className="text-petroleum-400 font-sans font-normal">
                      {" · "}
                      {t("latency", { ms: tool.latencyMs })}
                      {tool.isError ? ` · ${t("toolFailed")}` : ""}
                    </span>
                  </p>
                  <div>
                    <p className="text-petroleum-400">{t("asked")}</p>
                    <pre className="border-sand-200 max-h-40 overflow-auto rounded-lg border bg-white p-2 font-mono break-words whitespace-pre-wrap">
                      {tool.inputText || "{}"}
                    </pre>
                  </div>
                  <div>
                    <p className="text-petroleum-400">
                      {t("answered")}
                      {tool.truncated ? ` ${t("truncated")}` : ""}
                    </p>
                    <pre
                      className={`max-h-40 overflow-auto rounded-lg border bg-white p-2 font-mono break-words whitespace-pre-wrap ${
                        tool.isError ? "border-red-200" : "border-sand-200"
                      }`}
                    >
                      {tool.resultText}
                    </pre>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>

        <dl className="text-petroleum-500 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt>{t("model")}</dt>
          <dd className="font-mono">
            {view.model}
            {view.fellBack ? ` · ${t("fellBack")}` : ""}
          </dd>
          <dt>{t("tokens")}</dt>
          <dd>
            {t("tokenLine", {
              input: view.tokens.inputTokens,
              cacheRead: view.tokens.cacheReadTokens,
              cacheWrite: view.tokens.cacheWriteTokens,
              output: view.tokens.outputTokens,
            })}
          </dd>
          <dt>{t("cost")}</dt>
          <dd>
            {formatUsd(view.costCents, locale)}
            {view.priceKnown ? "" : ` · ${t("priceUnknown")}`}
          </dd>
          <dt>{t("time")}</dt>
          <dd>{t("latency", { ms: view.latencyMs })}</dd>
        </dl>
      </div>
    </details>
  );
}
