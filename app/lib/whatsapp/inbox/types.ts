import type { ReplyWindow } from "@/lib/whatsapp/inbox/window";

/**
 * The shapes of the WhatsApp inbox, shared by every stage of it: the webhook
 * that records what arrives, the server core that reads and answers, the
 * routes, and the screen.
 *
 * PURE and importing nothing server-side: the screen loads this file in the
 * browser. It names no table and no function of the database on purpose: only
 * the server modules of `app/lib/whatsapp/inbox/` and the webhook may.
 *
 * The two `*Row` types are the columns of the two tables, as the database
 * returns them (snake_case, timestamps as ISO strings). The two `*Summary` and
 * `*View` types are what the server hands to the screen: no storage path, no
 * provider id, nothing the browser has no use for.
 */

/** A text body is cut at this many characters (WhatsApp's own limit). */
export const MESSAGE_BODY_MAX = 4096;
/** The list's last line is cut at this many characters. */
export const PREVIEW_MAX = 200;
/** A file bigger than this is not copied (`media.state = 'too_large'`). */
export const MAX_MEDIA_BYTES = 25 * 1024 * 1024;

export const CONVERSATION_STATUSES = ["open", "closed"] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];

/** Who answers: the team, or (phase 2b) the agent. Today always the team. */
export const CONVERSATION_HANDLERS = ["team", "agent"] as const;
export type ConversationHandler = (typeof CONVERSATION_HANDLERS)[number];

export const MESSAGE_DIRECTIONS = ["in", "out"] as const;
export type MessageDirection = (typeof MESSAGE_DIRECTIONS)[number];

export const MESSAGE_AUTHORS = ["client", "team", "agent", "system"] as const;
export type MessageAuthor = (typeof MESSAGE_AUTHORS)[number];

export const MESSAGE_KINDS = [
  "text",
  "image",
  "audio",
  "video",
  "document",
  "sticker",
  "location",
  "contacts",
  "reaction",
  "button",
  "interactive",
  "template",
  "unsupported",
] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

/** The kinds that carry a file: each has `media`, and nothing else does. */
export const MEDIA_KINDS = [
  "image",
  "audio",
  "video",
  "document",
  "sticker",
] as const satisfies readonly MessageKind[];
export type MediaKind = (typeof MEDIA_KINDS)[number];

export const MESSAGE_STATUSES = [
  "received",
  "sending",
  "sent",
  "delivered",
  "read",
  "failed",
] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

/** Where the copy of a file stands. */
export const MEDIA_STATES = [
  "pending",
  "stored",
  "failed",
  "too_large",
] as const;
export type MediaState = (typeof MEDIA_STATES)[number];

export function isMessageKind(value: unknown): value is MessageKind {
  return (MESSAGE_KINDS as readonly unknown[]).includes(value);
}

export function isMediaKind(value: unknown): value is MediaKind {
  return (MEDIA_KINDS as readonly unknown[]).includes(value);
}

/**
 * The `media` column of a message: a file, by where it is kept and what Meta
 * said about it. Meta's own link to the file is never stored: it lives five
 * minutes, and the id is what is asked again.
 */
export type MessageMedia = {
  /** Where the copy is kept; null until it has been stored. */
  path: string | null;
  /** The file's type as Meta stated it, lower case, without parameters. */
  mime: string | null;
  /** Bytes; null until the copy was made. */
  size: number | null;
  /** The hash Meta sent, or ours once the copy was made. */
  sha256: string | null;
  /** A document's own file name, scrubbed. */
  filename: string | null;
  /** Meta's id of the file: how it is asked for again. */
  metaMediaId: string;
  state: MediaState;
};

/** One row of the conversations table: one per phone number. */
export type ConversationRow = {
  id: string;
  /** E.164: `+` and 8 to 15 digits. */
  phone: string;
  /** The contact of that number; null when none matches or several do. */
  contact_id: string | null;
  /** The name of her WhatsApp profile, as Meta sent it. */
  profile_name: string | null;
  status: ConversationStatus;
  handler: ConversationHandler;
  /** Her last message: the 24-hour window counts from here. */
  last_inbound_at: string | null;
  last_message_at: string | null;
  /** At most 200 characters, one line. */
  last_message_preview: string | null;
  last_message_direction: MessageDirection | null;
  /** Her messages nobody has opened. */
  unread_count: number;
  /** Her first message since the last answer; null once answered or closed. */
  unanswered_since: string | null;
  /** When the office was emailed about that wait; null until then. */
  alerted_at: string | null;
  created_at: string;
  updated_at: string;
};

/** One row of the messages table: one per message, in either direction. */
export type MessageRow = {
  id: string;
  conversation_id: string;
  direction: MessageDirection;
  author: MessageAuthor;
  /** The administrator who answered; null for her messages and the agent's. */
  author_user_id: string | null;
  kind: MessageKind;
  /** Text, a caption, a button's text. At most 4096 characters. */
  body: string | null;
  media: MessageMedia | null;
  /** Meta's id (`wamid`): the key that makes a repeated delivery harmless. */
  provider_id: string | null;
  /** The provider id of the message this one answers or reacts to. */
  reply_to_provider_id: string | null;
  status: MessageStatus;
  /** Meta's reason for a failure, or `[unconfirmed]`. */
  error: string | null;
  sent_at: string | null;
  created_at: string;
};

/** What the list of conversations shows of one of them. */
export type ConversationSummary = {
  id: string;
  /** The contact's name, else her WhatsApp profile name, else the number. */
  displayName: string;
  /** E.164. */
  phone: string;
  /** The linked contact, or null (the screen says so). */
  contact: { id: string; name: string } | null;
  /** One line, at most 200 characters. */
  preview: string;
  /** When of the last message, ISO; null for a conversation with none. */
  lastMessageAt: string | null;
  lastMessageDirection: MessageDirection | null;
  unreadCount: number;
  /** Her first message waiting for an answer; null when answered. */
  unansweredSince: string | null;
  status: ConversationStatus;
  /** Whether the team may write freely, and for how long. */
  window: ReplyWindow;
};

/** A file as the screen sees it: never its storage path. */
export type MessageMediaView = {
  state: MediaState;
  mime: string | null;
  filename: string | null;
  size: number | null;
};

/** What the thread shows of one message. */
export type MessageView = {
  id: string;
  direction: MessageDirection;
  author: MessageAuthor;
  kind: MessageKind;
  /** Plain text: the screen draws it as text, never as markup. */
  text: string | null;
  media: MessageMediaView | null;
  status: MessageStatus;
  error: string | null;
  /** When it was sent or received, ISO. */
  at: string;
};

/**
 * A notice the SYSTEM already sent to the person of a conversation, shown in
 * her thread as a read-only line so the team knows what she is answering
 * (a booking's confirmation or reminder, a campaign). Never her own words:
 * only the line the history kept (the subject of an email, the message of a
 * WhatsApp notice as it went out) or the campaign's name, and how far it got.
 */
export type ContextLine = {
  /** `booking:<id>` or `campaign:<id>`: never a message's id. */
  id: string;
  /** When it was sent, ISO. */
  at: string;
  /** Where it comes from: the history of her bookings, or a campaign. */
  source: "booking" | "campaign";
  /** The channel it went by. */
  channel: "whatsapp" | "email";
  /** Plain text: the line the history kept (a booking) or the campaign's name. */
  title: string;
  /** How far it got: `read` is opened, for a campaign. */
  status: "sent" | "delivered" | "read";
};
