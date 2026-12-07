"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { IconArrowLeft } from "@/components/ui/icons";
import { LoadFailed } from "@/components/dashboard/load-failed";
import type {
  ContextLine,
  ConversationSummary,
  MessageView,
} from "@/lib/whatsapp/inbox/types";
import type { SupportedLocale } from "@/utils/format";
import { groupItemsByDay, isNearBottom, mergeThread } from "../_lib/thread";
import type { PolledStatus } from "../_lib/use-polled";
import { ContactSheet } from "./contact-sheet";
import { ContextNotice } from "./context-notice";
import { MessageBubble } from "./message-bubble";

/**
 * The right column: who she is, her messages, and (below them, handed in) the
 * box to answer.
 *
 * The thread scrolls to its end when it opens and when a message arrives while
 * the team is at the end of it; if somebody scrolled up to read, a new message
 * does not drag them down. Closing and reopening are one button.
 */

export function ThreadPane({
  status,
  conversation,
  messages,
  context,
  hasEarlier,
  refreshFailed,
  locale,
  now,
  statusBusy,
  statusFailed,
  onBack,
  onToggleStatus,
  onRetry,
  onWriteAgain,
  contact,
  footer,
}: {
  status: PolledStatus;
  conversation: ConversationSummary | null;
  messages: MessageView[];
  /** What the system already sent to her: read only lines between the messages. */
  context: readonly ContextLine[];
  hasEarlier: boolean;
  refreshFailed: boolean;
  locale: SupportedLocale;
  now: number;
  statusBusy: boolean;
  statusFailed: boolean;
  onBack: () => void;
  onToggleStatus: () => void;
  onRetry: () => void;
  onWriteAgain: (text: string) => void;
  contact: React.ReactNode;
  footer: React.ReactNode;
}) {
  const t = useTranslations("dashboard.whatsappInbox");
  const tCommon = useTranslations("dashboard.common");
  const scroller = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const [contactOpen, setContactOpen] = useState(false);

  useEffect(() => {
    const box = scroller.current;
    if (box && atEnd.current) box.scrollTop = box.scrollHeight;
  }, [messages, context]);

  if (status === "missing") {
    return (
      <p
        role="alert"
        className="text-petroleum-400 flex flex-1 items-center justify-center px-6 text-center text-sm"
      >
        {t("thread.missing")}
      </p>
    );
  }
  if (status === "denied" && !conversation) {
    return (
      <p
        role="alert"
        className="text-petroleum-400 flex flex-1 items-center justify-center px-6 text-center text-sm"
      >
        {t("thread.denied")}
      </p>
    );
  }
  if (status === "failed") {
    return (
      <div className="flex flex-1 items-center justify-center">
        <LoadFailed message={t("thread.loadFailed")} onRetry={onRetry} />
      </div>
    );
  }
  if (!conversation) {
    return (
      <p
        role="status"
        aria-busy="true"
        className="text-petroleum-400 flex flex-1 items-center justify-center px-6 text-center text-sm"
      >
        {t("thread.loading")}
      </p>
    );
  }

  const groups = groupItemsByDay(
    mergeThread(messages, context, hasEarlier),
    now,
    locale,
    { today: t("thread.today"), yesterday: t("thread.yesterday") },
  );
  const closed = conversation.status === "closed";

  return (
    <>
      <header className="border-sand-200 flex flex-col border-b bg-white">
        <div className="flex items-center gap-3 px-4 py-3">
          <button
            type="button"
            onClick={onBack}
            aria-label={t("thread.back")}
            className="text-petroleum-500 hover:bg-sand-100 -ml-2 rounded-full p-2 lg:hidden"
          >
            <IconArrowLeft className="size-5" />
          </button>
          {/* Her name opens her details in a sheet at the side (the owner's
              choice, 2026-12-07): above the messages there is only who she
              is, never the whole record. */}
          <h2 className="min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setContactOpen(true)}
              aria-haspopup="dialog"
              title={t("contact.show")}
              className="hover:bg-sand-100 focus-visible:ring-petroleum-500 -mx-2 flex w-full min-w-0 flex-col rounded-xl px-2 py-1 text-left focus-visible:ring-2 focus-visible:outline-none"
            >
              <span className="text-petroleum-700 truncate text-base font-medium">
                {conversation.displayName}
              </span>
              <span className="text-petroleum-400 flex items-center gap-2 text-xs font-normal">
                <span>{conversation.phone}</span>
                {closed && (
                  <span className="bg-sand-200 text-petroleum-500 rounded-full px-2 py-0.5">
                    {t("thread.closedBadge")}
                  </span>
                )}
              </span>
            </button>
          </h2>
          <button
            type="button"
            onClick={onToggleStatus}
            disabled={statusBusy}
            className="border-petroleum-700 text-petroleum-700 hover:bg-petroleum-50 shrink-0 rounded-full border px-4 py-1.5 text-sm font-medium disabled:opacity-50"
          >
            {closed ? t("thread.reopen") : t("thread.close")}
          </button>
        </div>
        {statusFailed && (
          <p role="alert" className="px-4 pb-2 text-sm text-red-600">
            {t("thread.statusFailed")}
          </p>
        )}
      </header>

      {contactOpen && (
        <ContactSheet
          label={t("contact.heading")}
          title={conversation.displayName}
          subtitle={conversation.phone}
          closeLabel={tCommon("close")}
          onClose={() => setContactOpen(false)}
        >
          {contact}
        </ContactSheet>
      )}

      {status === "denied" && (
        <p role="alert" className="bg-sand-100 px-4 py-2 text-xs text-red-600">
          {t("thread.denied")}
        </p>
      )}

      {refreshFailed && (
        <p
          role="status"
          className="bg-sand-100 text-petroleum-500 px-4 py-2 text-xs"
        >
          {t("thread.refreshFailed")}
        </p>
      )}

      <div
        ref={scroller}
        role="log"
        aria-label={t("thread.messages")}
        onScroll={() => {
          const box = scroller.current;
          if (box) atEnd.current = isNearBottom(box);
        }}
        className="bg-sand-50 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-4 py-4"
      >
        {hasEarlier && (
          <p className="text-petroleum-300 pb-2 text-center text-xs">
            {t("thread.earlier")}
          </p>
        )}
        {groups.length === 0 && (
          <p className="text-petroleum-400 py-10 text-center text-sm">
            {t("thread.empty")}
          </p>
        )}
        {groups.map((group) => (
          <div key={group.day || "unknown"} className="flex flex-col gap-1.5">
            {group.heading && (
              <p className="text-petroleum-400 sticky top-0 z-10 my-2 self-center rounded-full bg-white/90 px-3 py-0.5 text-xs">
                {group.heading}
              </p>
            )}
            {group.items.map((item) =>
              item.type === "message" ? (
                <MessageBubble
                  key={item.message.id}
                  message={item.message}
                  locale={locale}
                  onWriteAgain={onWriteAgain}
                />
              ) : (
                <ContextNotice
                  key={item.line.id}
                  line={item.line}
                  locale={locale}
                />
              ),
            )}
          </div>
        ))}
      </div>

      {footer}
    </>
  );
}
