"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { IconArrowLeft } from "@/components/ui/icons";
import { LoadFailed } from "@/components/dashboard/load-failed";
import type {
  ConversationSummary,
  MessageView,
} from "@/lib/whatsapp/inbox/types";
import type { SupportedLocale } from "@/utils/format";
import { groupItemsByDay, isNearBottom, threadItems } from "../_lib/thread";
import type { PolledStatus } from "../_lib/use-polled";
import { ContactSheet } from "./contact-sheet";
import { MessageBubble } from "./message-bubble";
import { LoadingRegion } from "@/components/dashboard/skeletons";

/**
 * The right column: who she is, her messages, and (below them, handed in) the
 * box to answer.
 *
 * The thread scrolls to its end when it opens and when a message arrives while
 * the team is at the end of it; if somebody scrolled up to read, a new message
 * does not drag them down. There is no «close»: opening a conversation is
 * what attends it (the owner's decision, 2026-12-07).
 */

export function ThreadPane({
  status,
  conversation,
  messages,
  hasEarlier,
  refreshFailed,
  locale,
  now,
  onBack,
  onRetry,
  onWriteAgain,
  contact,
  footer,
}: {
  status: PolledStatus;
  conversation: ConversationSummary | null;
  messages: MessageView[];
  hasEarlier: boolean;
  refreshFailed: boolean;
  locale: SupportedLocale;
  now: number;
  onBack: () => void;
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
  }, [messages]);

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
      <LoadingRegion
        label={t("thread.loading")}
        className="flex flex-1 flex-col justify-end gap-3 px-4 py-4"
      >
        {["w-1/2", "w-2/3 self-end", "w-1/3", "w-1/2 self-end"].map((size) => (
          <div
            key={size}
            className={`bg-sand-100 h-12 animate-pulse rounded-2xl ${size}`}
          />
        ))}
      </LoadingRegion>
    );
  }

  const groups = groupItemsByDay(threadItems(messages), now, locale, {
    today: t("thread.today"),
    yesterday: t("thread.yesterday"),
  });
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
              <span className="text-petroleum-400 text-xs font-normal">
                {conversation.phone}
              </span>
            </button>
          </h2>
        </div>
      </header>

      {contactOpen && (
        <ContactSheet
          label={t("contact.heading")}
          title={t("contact.heading")}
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
            {group.items.map((item) => (
              <MessageBubble
                key={item.message.id}
                message={item.message}
                locale={locale}
                onWriteAgain={onWriteAgain}
              />
            ))}
          </div>
        ))}
      </div>

      {footer}
    </>
  );
}
