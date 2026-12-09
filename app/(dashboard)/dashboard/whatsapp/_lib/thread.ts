import type { SupportedLocale } from "@/utils/format";
import { isUnconfirmed, UNCONFIRMED_MARK } from "@/lib/whatsapp/inbox/delivery";
import type {
  ConversationSummary,
  MessageView,
} from "@/lib/whatsapp/inbox/types";
import { canaryDay, dayHeading, type DayWords } from "./times";

/**
 * What the thread decides before it draws: which ticks a message gets, how the
 * messages group by day, which of her messages the screen may report as read,
 * and how a list that is read in pages and polled is put together. All PURE:
 * the components only draw what these answer.
 *
 * What a client wrote is DATA. Nothing here turns text into markup; the strings
 * pass through untouched for the component to draw as text.
 */

export type Tick =
  "none" | "sending" | "sent" | "delivered" | "read" | "failed";

export type DeliveryView = {
  tick: Tick;
  /** Failed, and nobody knows whether it reached her: never sent again by itself. */
  unconfirmed: boolean;
  /** Meta's reason, one line, without our own mark; null when there is none to show. */
  reason: string | null;
};

/**
 * The ticks of a message. Hers have none; what the team sent goes from
 * `sending` to `sent`, `delivered` and `read`, or ends `failed`, in which case
 * `unconfirmed` says whether it may have gone out all the same.
 */
export function deliveryView(
  message: Pick<MessageView, "direction" | "status" | "error">,
): DeliveryView {
  if (message.direction === "in") {
    return { tick: "none", unconfirmed: false, reason: null };
  }
  if (message.status === "failed") {
    const unconfirmed = isUnconfirmed(message.error);
    const text = (message.error ?? "").replace(UNCONFIRMED_MARK, "").trim();
    return { tick: "failed", unconfirmed, reason: text === "" ? null : text };
  }
  const tick: Tick =
    message.status === "sending"
      ? "sending"
      : message.status === "delivered"
        ? "delivered"
        : message.status === "read"
          ? "read"
          : "sent";
  return { tick, unconfirmed: false, reason: null };
}

export type DayGroup = {
  /** `YYYY-MM-DD` on the Canary clock; "" for messages whose time cannot be read. */
  day: string;
  heading: string;
  messages: MessageView[];
};

/** The messages, in the order given, grouped by the Canary day each was sent on. */
export function groupByDay(
  messages: readonly MessageView[],
  now: number,
  locale: SupportedLocale,
  words: DayWords,
): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const message of messages) {
    const day = canaryDay(message.at) ?? "";
    const last = groups[groups.length - 1];
    if (last && last.day === day) {
      last.messages.push(message);
      continue;
    }
    groups.push({
      day,
      heading: day === "" ? "" : dayHeading(message.at, now, locale, words),
      messages: [message],
    });
  }
  return groups;
}

/** What the thread draws, in order: her and the team's messages. */
export type ThreadItem = { type: "message"; at: string; message: MessageView };

/**
 * The messages as the thread draws them, in exactly the order they came in
 * (the server's: by when they were stored, which is not always the order of
 * the times they carry). The system's notices to her (emails, campaigns) are
 * no longer drawn between them: the owner had them taken out on 2026-12-07.
 */
export function threadItems(messages: readonly MessageView[]): ThreadItem[] {
  return messages.map((message) => ({
    type: "message",
    at: message.at,
    message,
  }));
}

export type ItemGroup = {
  day: string;
  heading: string;
  items: ThreadItem[];
};

/** The items, in the order given, grouped by the Canary day each was sent on. */
export function groupItemsByDay(
  items: readonly ThreadItem[],
  now: number,
  locale: SupportedLocale,
  words: DayWords,
): ItemGroup[] {
  const groups: ItemGroup[] = [];
  for (const item of items) {
    const day = canaryDay(item.at) ?? "";
    const last = groups[groups.length - 1];
    if (last && last.day === day) {
      last.items.push(item);
      continue;
    }
    groups.push({
      day,
      heading: day === "" ? "" : dayHeading(item.at, now, locale, words),
      items: [item],
    });
  }
  return groups;
}

/** The thread with one message put in: replaced when its id is there, else added at the end. */
export function withMessage(
  messages: readonly MessageView[],
  message: MessageView,
): MessageView[] {
  const at = messages.findIndex((m) => m.id === message.id);
  if (at === -1) return [...messages, message];
  const next = [...messages];
  next[at] = message;
  return next;
}

/**
 * The instant to report as seen when the thread is open: the time of the
 * newest message of HERS on screen, exactly as the server wrote it (parsing it
 * and printing it again could lose the fraction of a second that decides
 * whether the server counts it as seen). Null when there is nothing to mark:
 * nothing unread and nothing waiting (seeing a conversation is attending it,
 * so one read but still waiting is marked too), no message of hers drawn, or
 * nobody is looking.
 *
 * "Newest" is by the TIME a message carries, not by its place in the list: the
 * list is in the order the messages were stored, and Meta can deliver one of
 * hers after another that was sent later. The server marks the conversation
 * read only when her last message is not newer than the instant reported, so
 * reporting the last one STORED (older than an earlier-stored one) would be
 * refused every time and leave the conversation unread for good. On a tie the
 * later of the two in the list is reported.
 */
export function seenAtOf(input: {
  unreadCount: number;
  /** Whether she is waiting for the team (`unansweredSince` is set). */
  waiting?: boolean;
  messages: readonly MessageView[];
  visible: boolean;
}): string | null {
  if (!input.visible) return null;
  if (input.unreadCount <= 0 && input.waiting !== true) return null;
  let newest: string | null = null;
  let newestAt = Number.NEGATIVE_INFINITY;
  for (const message of input.messages) {
    if (message.direction !== "in") continue;
    const parsed = Date.parse(message.at);
    // A time that cannot be read ranks last, but is still reported when it is
    // all there is (the server judges it).
    const at = Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
    if (newest === null || at >= newestAt) {
      newest = message.at;
      newestAt = at;
    }
  }
  return newest;
}

/** What the screen reports when it has seen a thread. */
export type SeenMark = {
  /** `seenAtOf`: the time of the newest message of hers on screen. */
  seenAt: string;
  /**
   * The LAST message of hers in the thread as drawn, which is in the order
   * the messages were stored: the server marks only when nothing of hers was
   * stored after it. Null when no message of hers is drawn.
   */
  seenMessageId: string | null;
};

/** `seenAtOf`, with the last message of hers drawn; null when there is nothing to mark. */
export function seenMarkOf(
  input: Parameters<typeof seenAtOf>[0],
): SeenMark | null {
  const seenAt = seenAtOf(input);
  if (seenAt === null) return null;
  let last: string | null = null;
  for (const message of input.messages) {
    if (message.direction === "in") last = message.id;
  }
  return { seenAt, seenMessageId: last };
}

/**
 * The key a mark is sent ONCE for while the thread stays open. It carries the
 * conversation's wait as the server last read it (unread count and since
 * when she waits) and the last message of hers drawn, not only `seenAt`: a
 * message of hers stored after the mark with a time that is NOT newer (Meta
 * stamps whole seconds and delivers out of order) leaves `seenAt` as it was
 * but renews the wait, and the screen must mark it again, or the office is
 * emailed about a conversation that is open on screen.
 */
export function markKeyOf(
  conversationId: string,
  mark: SeenMark,
  wait: { unreadCount: number; unansweredSince: string | null },
): string {
  return [
    conversationId,
    mark.seenAt,
    mark.seenMessageId ?? "",
    String(wait.unreadCount),
    wait.unansweredSince ?? "",
  ].join("|");
}

/** Whether a scrolled box is at (or within `threshold` pixels of) its end. */
export function isNearBottom(
  box: { scrollTop: number; clientHeight: number; scrollHeight: number },
  threshold = 80,
): boolean {
  return box.scrollHeight - box.scrollTop - box.clientHeight <= threshold;
}

/**
 * The list after a poll: the first page as just read, then the pages loaded
 * further down that are not already in it, in the order given. A conversation
 * that moved to the top since the pages were read is not shown twice.
 */
export function mergeConversations(
  first: readonly ConversationSummary[],
  rest: readonly ConversationSummary[],
): ConversationSummary[] {
  const seen = new Set(first.map((c) => c.id));
  return [...first, ...rest.filter((c) => !seen.has(c.id))];
}

/** The same conversations added to the end of a list, each id once. */
export function appendConversations(
  list: readonly ConversationSummary[],
  more: readonly ConversationSummary[],
): ConversationSummary[] {
  return mergeConversations(list, more);
}

/**
 * Whether she has never written, as far as the screen can tell. The thread read
 * holds only the latest messages: when there are earlier ones, "none of hers on
 * screen" says nothing about a client who wrote long ago.
 */
export function neverWrote(
  messages: readonly MessageView[],
  hasEarlier: boolean,
): boolean {
  return !hasEarlier && !messages.some((message) => message.direction === "in");
}
