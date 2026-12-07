"use client";

import { useTranslations } from "next-intl";
import type { ContextLine } from "@/lib/whatsapp/inbox/types";
import type { SupportedLocale } from "@/utils/format";
import { clockOf } from "../_lib/times";

/**
 * One notice the system already sent to the person of the conversation (a
 * booking's confirmation or reminder, a campaign), drawn between her messages
 * and the team's as a small centred line: read only, never a bubble, so it is
 * never taken for something she or the team wrote.
 *
 * EVERYTHING IS DRAWN AS TEXT. The line of a booking's history and a
 * campaign's name are the centre's own words, but they are plain strings like
 * every other and leave this component as text nodes.
 */
export function ContextNotice({
  line,
  locale,
}: {
  line: ContextLine;
  locale: SupportedLocale;
}) {
  const t = useTranslations("dashboard.whatsappInbox.context");
  return (
    <p
      data-context-line={line.source}
      className="border-sand-300 text-petroleum-400 mx-auto flex max-w-[90%] flex-wrap items-center justify-center gap-x-1.5 rounded-2xl border border-dashed bg-white/70 px-3 py-1 text-center text-xs [overflow-wrap:anywhere]"
    >
      <span className="font-medium">{t(`sentBy.${line.channel}`)}</span>
      <span aria-hidden="true">·</span>
      <span>
        {line.source === "campaign"
          ? t("campaign", { name: line.title })
          : line.title}
      </span>
      <span aria-hidden="true">·</span>
      <span>{t(`states.${line.status}`)}</span>
      <time dateTime={line.at}>{clockOf(line.at, locale)}</time>
    </p>
  );
}
