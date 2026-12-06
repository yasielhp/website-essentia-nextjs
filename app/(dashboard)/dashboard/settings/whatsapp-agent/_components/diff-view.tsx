"use client";

import { useTranslations } from "next-intl";
import { collapseDiff } from "@/lib/whatsapp/agent/diff-collapse";
import type { LineDiff } from "@/lib/whatsapp/agent/prompt-diff";

/**
 * A line diff of two texts, drawn as TEXT: every line is a text node inside a
 * `<pre>`, never HTML, so what the prompt says (or what a model proposed) can
 * not become markup. Added and removed lines carry a sign as well as a colour
 * (colour alone is not for everybody) and a word for a screen reader. Long
 * runs of unchanged lines are folded into a marker: a change is a handful of
 * lines in a long text.
 */
export function DiffView({ diff }: { diff: LineDiff }) {
  const t = useTranslations("dashboard.whatsappAgent.diff");
  const segments = collapseDiff(diff.lines);

  return (
    <div className="border-sand-200 overflow-x-auto rounded-xl border bg-white text-xs">
      {diff.coarse && (
        <p className="border-sand-200 bg-yellow-50 px-3 py-2 text-yellow-800">
          {t("coarse")}
        </p>
      )}
      {segments.length === 0 && (
        <p className="text-petroleum-400 px-3 py-2">{t("empty")}</p>
      )}
      {segments.map((segment, i) =>
        segment.kind === "gap" ? (
          <p
            key={`gap-${i}`}
            className="bg-sand-50 text-petroleum-400 px-3 py-1 italic"
          >
            {t("gap", { count: segment.count })}
          </p>
        ) : (
          <div key={`lines-${i}`}>
            {segment.lines.map((line, j) => (
              <pre
                key={j}
                className={`flex gap-2 px-3 py-0.5 font-mono text-xs break-words whitespace-pre-wrap ${
                  line.kind === "add"
                    ? "bg-green-50 text-green-800"
                    : line.kind === "del"
                      ? "bg-red-50 text-red-700"
                      : "text-petroleum-500"
                }`}
              >
                <span aria-hidden="true" className="w-3 shrink-0 select-none">
                  {line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}
                </span>
                {line.kind !== "same" && (
                  <span className="sr-only">
                    {line.kind === "add" ? t("added") : t("removed")}
                  </span>
                )}
                <span className="min-w-0">{line.text || " "}</span>
              </pre>
            ))}
          </div>
        ),
      )}
    </div>
  );
}
