import type { SupportedLocale } from "@/utils/format";
import { isUnconfirmed, UNCONFIRMED_MARK } from "@/lib/whatsapp/inbox/delivery";
import type {
  ContextLine,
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

/** What the thread draws, in order: her and the team's messages, and the system's notices between them. */
export type ThreadItem =
  | { type: "message"; at: string; message: MessageView }
  | { type: "context"; at: string; line: ContextLine };

/**
 * The messages and the system's notices as one list, by time. The MESSAGES
 * keep exactly the order they came in (the server's: by when they were stored,
 * which is not always the order of the times they carry); each notice goes
 * before the first message that is later than it, and the ones later than all
 * of them go last. Notices at the same instant as a message come after it.
 *
 * With `hasEarlier` the thread shows only its latest messages, so a notice
 * older than the first of them belongs to the part that is not shown and is
 * left out: it would hang above the thread with nothing around it.
 */
export function mergeThread(
  messages: readonly MessageView[],
  lines: readonly ContextLine[],
  hasEarlier = false,
): ThreadItem[] {
  const firstShown = messages.length > 0 ? Date.parse(messages[0]!.at) : NaN;
  const pending = lines
    .filter((line) => Number.isFinite(Date.parse(line.at)))
    .filter(
      (line) =>
        !hasEarlier ||
        !Number.isFinite(firstShown) ||
        Date.parse(line.at) >= firstShown,
    )
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

  const items: ThreadItem[] = [];
  let next = 0;
  for (const message of messages) {
    const at = Date.parse(message.at);
    while (
      next < pending.length &&
      Number.isFinite(at) &&
      Date.parse(pending[next]!.at) < at
    ) {
      const line = pending[next]!;
      items.push({ type: "context", at: line.at, line });
      next += 1;
    }
    items.push({ type: "message", at: message.at, message });
  }
  for (; next < pending.length; next += 1) {
    const line = pending[next]!;
    items.push({ type: "context", at: line.at, line });
  }
  return items;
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
 * nothing unread, no message of hers drawn, or nobody is looking.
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
  messages: readonly MessageView[];
  visible: boolean;
}): string | null {
  if (!input.visible || input.unreadCount <= 0) return null;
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
