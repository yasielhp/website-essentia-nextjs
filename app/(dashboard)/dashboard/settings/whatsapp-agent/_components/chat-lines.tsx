"use client";

import { useTranslations } from "next-intl";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { formatStamp } from "@/lib/whatsapp/agent/screen-format";
import type { ChatLine } from "@/lib/whatsapp/agent/playground-state";
import type { LineRating } from "@/lib/whatsapp/agent/rating-state";
import { RatingBar } from "./rating-bar";
import { TraceDetails } from "./trace-details";

/**
 * The messages of a test conversation. Every word is a TEXT node: what the
 * agent wrote and what the pretend client wrote are shown with their line
 * breaks and nothing else, never as HTML. Under each answer of the agent,
 * «Qué ha hecho» and the two rating buttons.
 */
export function ChatLines({
  lines,
  sessionId,
  ratings,
  onRated,
  pending,
}: {
  lines: readonly ChatLine[];
  sessionId: string | null;
  ratings: Record<number, LineRating>;
  onRated: (index: number, rating: LineRating) => void;
  /** The pretend client's message that is waiting for its answer. */
  pending: string | null;
}) {
  const t = useTranslations("dashboard.whatsappAgent.playground");
  const locale = useDashboardLocale();

  return (
    <ol className="flex flex-col gap-4">
      {lines.map((line) => (
        <li
          key={line.index}
          className={`flex flex-col gap-1.5 ${line.role === "client" ? "items-end" : "items-start"}`}
        >
          <p className="text-petroleum-400 text-xs">
            {line.role === "client" ? t("roles.client") : t("roles.agent")}
            {" · "}
            {formatStamp(line.at, locale)}
          </p>
          <p
            className={`max-w-[92%] rounded-2xl px-4 py-2.5 text-sm break-words whitespace-pre-wrap ${
              line.role === "client"
                ? "bg-petroleum-700 text-white"
                : "border-sand-200 text-petroleum-700 border bg-white"
            }`}
          >
            {line.text}
          </p>
          {line.role === "agent" && (
            <div className="flex max-w-[92%] min-w-0 flex-col gap-2">
              <TraceDetails trace={line.trace} />
              {sessionId && (
                <RatingBar
                  sessionId={sessionId}
                  index={line.index}
                  rating={ratings[line.index]}
                  onRated={onRated}
                />
              )}
            </div>
          )}
        </li>
      ))}
      {pending !== null && (
        <li className="flex flex-col items-end gap-1.5">
          <p className="text-petroleum-400 text-xs">{t("roles.client")}</p>
          <p className="bg-petroleum-700/70 max-w-[92%] rounded-2xl px-4 py-2.5 text-sm break-words whitespace-pre-wrap text-white">
            {pending}
          </p>
        </li>
      )}
    </ol>
  );
}
