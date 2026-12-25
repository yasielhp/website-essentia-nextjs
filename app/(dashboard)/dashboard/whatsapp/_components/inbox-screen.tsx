"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { createPaymentLink } from "@/actions/payment-link";
import {
  markInboxRead,
  sendInboxReply,
  sendInboxTemplate,
} from "@/actions/whatsapp-inbox";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { getAccessToken } from "@/lib/client-session";
import type { TemplateLocale } from "@/lib/whatsapp/inbox/template-rules";
import type { ConversationSummary } from "@/lib/whatsapp/inbox/types";
import type { FilterName, ThreadRead } from "../_lib/api";
import { inboxApi } from "../_lib/client";
import { refreshCounts, useCounts } from "../_lib/counts-browser";
import { payableOf } from "../_lib/payable-bookings";
import {
  draftWithPayLink,
  payLinkValues,
  readPayLinkReply,
  type PayLinkOutcome,
  type PayLinkReply,
} from "../_lib/pay-link";
import { replyBoxState } from "../_lib/reply-state";
import { INBOX_PATH, parseSelected } from "../_lib/selection";
import { postMedia } from "../_lib/send-media";
import { OUTGOING_MAX_BYTES } from "@/lib/whatsapp/inbox/outgoing-media";
import {
  draftWithRetry,
  sendOutcome,
  unansweredOutcome,
  type ReplyNotice,
  type SendOutcome,
} from "../_lib/send-outcome";
import {
  templateSendResult,
  type TemplateSendResult,
} from "../_lib/template-state";
import { markKeyOf, neverWrote, seenMarkOf, withMessage } from "../_lib/thread";
import { useClock } from "../_lib/use-clock";
import { useContactPanel } from "../_lib/use-contact-panel";
import { useConversationList } from "../_lib/use-conversation-list";
import { useDebounced } from "../_lib/use-debounced";
import { usePolled } from "../_lib/use-polled";
import { useTabVisible } from "../_lib/use-visible";
import { ContactPanel } from "./contact-panel";
import { ConversationList } from "./conversation-list";
import { ReplyBox } from "./reply-box";
import { ThreadPane } from "./thread-pane";
import { notifySuccess } from "@/lib/feedback";

/**
 * The inbox: the list on the left, the open conversation on the right (one
 * column on a phone: the list, or the conversation when one is open).
 *
 * WHAT IS READ: routes, on a timer (the open thread every 10 seconds, the list
 * every 20), stopped while the tab is hidden. WHAT IS DONE: Server Actions
 * (answer, mark read, close or reopen), which Next runs one at a time, which
 * is why nothing that is polled is an action.
 *
 * Every decision (what a window says, what a reply's answer means, what may be
 * reported as seen) is a pure function in `../_lib/`, with its own tests; this
 * file only joins them to the page.
 */

/** The wait between two reads of the open thread. */
const THREAD_INTERVAL_MS = 10_000;

export function InboxScreen() {
  const t = useTranslations("dashboard.whatsappInbox");
  const tToasts = useTranslations("dashboard.toasts");
  const locale = useDashboardLocale();
  const router = useRouter();
  const selectedId = parseSelected(useSearchParams().get("c"));
  const now = useClock();
  const visible = useTabVisible();
  const counts = useCounts();

  const [filter, setFilter] = useState<FilterName>("all");
  const [search, setSearch] = useState("");
  const q = useDebounced(search.trim(), 300);
  const list = useConversationList(filter, q);

  const thread = usePolled<ThreadRead>({
    key: selectedId,
    intervalMs: THREAD_INTERVAL_MS,
    load: () => inboxApi.thread(selectedId ?? ""),
  });
  const conversation: ConversationSummary | null =
    thread.data?.conversation ?? null;
  const messages = thread.data?.messages ?? [];

  const contactId = conversation?.contact?.id ?? null;
  const { load: contactLoad, retry: retryContact } = useContactPanel(contactId);

  // What was typed, per conversation, kept for as long as the page is open.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    id: string;
    key: ReplyNotice;
  } | null>(null);
  // A template is sent from its own fields, and its notice is its own line.
  const [templateSendingId, setTemplateSendingId] = useState<string | null>(
    null,
  );
  const [templateNotice, setTemplateNotice] = useState<{
    id: string;
    key: ReplyNotice;
  } | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  const draft = selectedId ? (drafts[selectedId] ?? "") : "";
  const setDraft = useCallback(
    (text: string) => {
      if (!selectedId) return;
      setDrafts((prev) => ({ ...prev, [selectedId]: text }));
    },
    [selectedId],
  );

  // ── Reading a thread marks it read AND attended (the owner's decision,
  //    2026-12-07: there is no «close»): only while the tab is looked at, only
  //    up to the newest message of hers that is on screen.
  const unreadCount = conversation?.unreadCount ?? 0;
  const unansweredSince = conversation?.unansweredSince ?? null;
  const waiting = unansweredSince !== null;
  const mark = seenMarkOf({ unreadCount, waiting, messages, visible });
  const seenAt = mark?.seenAt ?? null;
  const seenMessageId = mark?.seenMessageId ?? null;
  // Sent once per key; the key carries the wait, so a wait renewed by a
  // message whose time is not newer is marked again (see `markKeyOf`).
  const markKey =
    selectedId && mark
      ? markKeyOf(selectedId, mark, { unreadCount, unansweredSince })
      : null;
  const marked = useRef<string | null>(null);
  const { patch, reload: reloadThread } = thread;
  const { reload: reloadList } = list;
  useEffect(() => {
    if (!selectedId || !seenAt || !markKey) return;
    if (marked.current === markKey) return;
    marked.current = markKey;
    void markInboxRead(getAccessToken(), {
      conversationId: selectedId,
      seenAt,
      ...(seenMessageId ? { seenMessageId } : {}),
    })
      .then((reply) => {
        if (!reply.ok || !reply.marked) {
          // Tried again when the thread is next read (a message of hers that
          // came in meanwhile is drawn by then).
          marked.current = null;
        }
        if (!reply.ok) return;
        if (reply.marked) {
          patch((data) => ({
            ...data,
            conversation: {
              ...data.conversation,
              unreadCount: 0,
              unansweredSince: null,
            },
          }));
        }
        reloadList();
        refreshCounts();
      })
      .catch(() => {
        marked.current = null;
      });
    // `thread.readAt` is here so that a failed attempt is retried on the next
    // read of the thread, not on every render.
  }, [
    selectedId,
    seenAt,
    seenMessageId,
    markKey,
    thread.readAt,
    patch,
    reloadList,
  ]);

  const send = useCallback(
    async (text: string) => {
      if (!selectedId || sendingId !== null || templateSendingId !== null) {
        return;
      }
      const id = selectedId;
      setSendingId(id);
      setNotice(null);
      let outcome: SendOutcome;
      try {
        outcome = sendOutcome(
          await sendInboxReply(getAccessToken(), {
            conversationId: id,
            body: text,
          }),
        );
      } catch {
        outcome = unansweredOutcome();
      }
      setSendingId(null);
      if (outcome.clearDraft) {
        setDrafts((prev) => ({ ...prev, [id]: "" }));
      }
      // Above the box: a toast below would cover what is being written.
      if (!outcome.notice)
        notifySuccess(tToasts("messageSent"), { position: "top-center" });
      const written = outcome.message;
      if (written) {
        // Only applies if that thread is still the one on screen.
        patch((data) => ({
          ...data,
          messages: withMessage(data.messages, written),
        }));
      }
      setNotice(outcome.notice ? { id, key: outcome.notice } : null);
      if (outcome.refresh) reloadThread();
      reloadList();
      refreshCounts();
    },
    [
      selectedId,
      sendingId,
      templateSendingId,
      patch,
      reloadThread,
      reloadList,
      tToasts,
    ],
  );

  /**
   * Sends a photo or an audio. One send at a time on the whole screen, like a
   * text. The words under a photo are the draft, cleared only when the photo
   * was accepted; an audio takes none, so the draft is left alone. Answers
   * whether it was accepted, so the box lets go of the file.
   */
  const sendFile = useCallback(
    async (
      file: File,
      kind: "image" | "document" | "audio",
      caption: string,
    ): Promise<boolean> => {
      if (!selectedId || sendingId !== null || templateSendingId !== null) {
        return false;
      }
      const id = selectedId;
      setSendingId(id);
      setNotice(null);
      let outcome: SendOutcome;
      let accepted = false;
      // A photo was made light when it was picked (`preparePhoto`); what is
      // still over the limit is refused here rather than by the server.
      const ready = file.size <= OUTGOING_MAX_BYTES ? file : null;
      if (ready === null) {
        outcome = sendOutcome({ ok: false, error: "too_large" });
      } else {
        const reply = await postMedia(
          id,
          ready,
          kind !== "audio" && caption !== "" ? caption : null,
        );
        outcome = reply ? sendOutcome(reply) : unansweredOutcome();
        accepted = reply?.ok === true;
      }
      setSendingId(null);
      if (!outcome.notice)
        notifySuccess(tToasts("messageSent"), { position: "top-center" });
      if (outcome.clearDraft && kind !== "audio") {
        setDrafts((prev) => ({ ...prev, [id]: "" }));
      }
      const written = outcome.message;
      if (written) {
        patch((data) => ({
          ...data,
          messages: withMessage(data.messages, written),
        }));
      }
      setNotice(outcome.notice ? { id, key: outcome.notice } : null);
      if (outcome.refresh) reloadThread();
      reloadList();
      refreshCounts();
      return accepted;
    },
    [
      selectedId,
      sendingId,
      templateSendingId,
      patch,
      reloadThread,
      reloadList,
      tToasts,
    ],
  );

  /**
   * Answers with a template. One send at a time on the whole screen (a text
   * going out holds a template back, and the other way round), so two cannot
   * race for the same conversation. What the picker does with its fields and
   * its list afterwards is `templateSendResult`: cleared when it was accepted,
   * kept for any other answer.
   */
  const sendTemplate = useCallback(
    async (input: {
      templateId: string;
      params: string[];
      locale: TemplateLocale;
    }): Promise<TemplateSendResult> => {
      if (!selectedId || sendingId !== null || templateSendingId !== null) {
        return "kept";
      }
      const id = selectedId;
      setTemplateSendingId(id);
      setTemplateNotice(null);
      let outcome: SendOutcome;
      let result: TemplateSendResult = "kept";
      try {
        const reply = await sendInboxTemplate(getAccessToken(), {
          conversationId: id,
          ...input,
        });
        result = templateSendResult(reply);
        outcome = sendOutcome(reply);
      } catch {
        outcome = unansweredOutcome();
      }
      setTemplateSendingId(null);
      if (!outcome.notice)
        notifySuccess(tToasts("templateSent"), { position: "top-center" });
      const written = outcome.message;
      if (written) {
        patch((data) => ({
          ...data,
          messages: withMessage(data.messages, written),
        }));
      }
      setTemplateNotice(outcome.notice ? { id, key: outcome.notice } : null);
      if (outcome.refresh) reloadThread();
      reloadList();
      refreshCounts();
      return result;
    },
    [
      selectedId,
      sendingId,
      templateSendingId,
      patch,
      reloadThread,
      reloadList,
      tToasts,
    ],
  );

  // ── The payment link (point 2.5 of the corrections): the bookings of the
  //    linked contact that wait for payment, and the call that makes the link.
  //    Its text goes into the draft of the conversation it was asked for, by a
  //    functional update, so what was typed meanwhile is kept and a switch to
  //    another conversation in the middle puts it where it belongs. It is
  //    never sent from here.
  const payable = payableOf(contactLoad, now);
  const createPayLink = useCallback(
    async (bookingId: string): Promise<PayLinkOutcome> => {
      if (!selectedId) return { ok: false, notice: "unknown" };
      const id = selectedId;
      const booking = payable.find((found) => found.id === bookingId);
      if (!booking) return { ok: false, notice: "not_found" };
      let reply: PayLinkReply;
      try {
        reply = await createPaymentLink(getAccessToken(), { bookingId });
      } catch {
        return { ok: false, notice: "unknown" };
      }
      const read = readPayLinkReply(reply);
      if (!read.ok) return read;
      // The client's text, in HER language, whatever the dashboard's is.
      const text = t(
        `reply.payLink.text.${read.link.locale}`,
        payLinkValues(booking, read.link),
      );
      setDrafts((prev) => ({
        ...prev,
        [id]: draftWithPayLink(prev[id] ?? "", text),
      }));
      notifySuccess(tToasts("payLinkCreated"), { position: "top-center" });
      return { ok: true };
    },
    [selectedId, payable, t, tToasts],
  );

  const writeAgain = useCallback(
    (text: string) => {
      if (!selectedId) return;
      setDrafts((prev) => ({
        ...prev,
        [selectedId]: draftWithRetry(prev[selectedId] ?? "", text),
      }));
      input.current?.focus();
    },
    [selectedId],
  );

  const boxState = conversation
    ? replyBoxState({
        window: conversation.window,
        readAt: thread.readAt,
        now,
        neverWrote: neverWrote(messages, thread.data?.hasEarlier ?? false),
      })
    : null;

  return (
    <div className="flex h-[calc(100dvh-3rem)] min-h-0 overflow-hidden bg-white">
      <section
        aria-label={t("list.heading")}
        className={`border-sand-200 min-h-0 w-full flex-col border-r lg:flex lg:w-96 lg:shrink-0 ${
          selectedId ? "hidden" : "flex"
        }`}
      >
        <ConversationList
          filter={filter}
          onFilter={setFilter}
          search={search}
          onSearch={setSearch}
          status={list.status}
          conversations={list.conversations}
          hasMore={list.hasMore}
          loadingMore={list.loadingMore}
          loadMoreFailed={list.loadMoreFailed}
          refreshFailed={list.refreshFailed}
          onLoadMore={list.loadMore}
          onRetry={list.reload}
          selectedId={selectedId}
          now={now}
          locale={locale}
          unanswered={counts.unanswered}
        />
      </section>

      <section
        className={`min-h-0 min-w-0 flex-1 flex-col lg:flex ${
          selectedId ? "flex" : "hidden"
        }`}
      >
        {selectedId === null ? (
          <p className="text-petroleum-400 flex flex-1 items-center justify-center px-6 text-center text-sm">
            {t("thread.none")}
          </p>
        ) : (
          <ThreadPane
            key={selectedId}
            status={thread.status}
            conversation={conversation}
            messages={messages}
            hasEarlier={thread.data?.hasEarlier ?? false}
            refreshFailed={thread.refreshFailed && thread.status === "ready"}
            locale={locale}
            now={now}
            onBack={() => router.push(INBOX_PATH)}
            onRetry={reloadThread}
            onWriteAgain={writeAgain}
            contact={
              conversation ? (
                <ContactPanel
                  conversation={conversation}
                  load={contactLoad}
                  onRetry={retryContact}
                  locale={locale}
                />
              ) : null
            }
            footer={
              conversation && boxState ? (
                <ReplyBox
                  conversationId={conversation.id}
                  state={boxState}
                  draft={draft}
                  onDraft={setDraft}
                  sending={sendingId === conversation.id}
                  notice={
                    notice && notice.id === conversation.id ? notice.key : null
                  }
                  onSend={(text) => void send(text)}
                  onSendFile={sendFile}
                  inputRef={input}
                  template={{
                    sending: templateSendingId === conversation.id,
                    notice:
                      templateNotice && templateNotice.id === conversation.id
                        ? templateNotice.key
                        : null,
                    onSend: sendTemplate,
                  }}
                  payLink={
                    payable.length > 0
                      ? { bookings: payable, onCreate: createPayLink }
                      : undefined
                  }
                />
              ) : null
            }
          />
        )}
      </section>
    </div>
  );
}
