import type { getAdminClient } from "@/lib/insforge-admin";
import { readAllPages } from "@/lib/campaigns/paged-read";
import {
  readInboundMessages,
  senderPhoneOf,
  type InboundMessage,
} from "@/lib/whatsapp/inbox/inbound";
import { cleanLine } from "@/lib/whatsapp/inbox/plain-text";
import { messagePreview } from "@/lib/whatsapp/inbox/preview";
import type { MessageMedia } from "@/lib/whatsapp/inbox/types";
import {
  isWelcomeKind,
  type WelcomeCandidate,
} from "@/lib/whatsapp/inbox/welcome-rules";
import { matchByPhone } from "@/lib/whatsapp/match";
import { isOptOutMessage } from "@/lib/whatsapp/optout";
import { toE164 } from "@/lib/whatsapp/phone";
import { loggable } from "@/lib/whatsapp/safe-log";

/**
 * What the webhook records of the WhatsApp inbox: the messages clients write,
 * and the delivery states of what the team sent from the dashboard.
 *
 * SERVER ONLY. The webhook hands in its own database client (one per request:
 * this module never makes one) and keeps the route thin; the route owns the
 * 200, this module owns what is written.
 *
 * Nothing here throws on a message it cannot store: Meta does not send a
 * message again once it has been acknowledged, so one bad message must cost
 * that message and nothing else. Each is recorded on its own, in order (the
 * list line and the counters follow the order they arrive in), and what
 * failed is logged by Meta's message id only, never by what the client wrote.
 *
 * The inbound message is stored by ONE function of the database,
 * `record_whatsapp_inbound`: it finds or makes the conversation of the number,
 * inserts the message idempotently by its `wamid` and moves the counters only
 * when a row really went in, so a message Meta delivers twice counts once. This
 * file is its only caller, and `inbox-writes.test.ts` holds it to that.
 */

type Db = ReturnType<typeof getAdminClient>["database"];

/** What is read of a contact to find the one that owns a number. */
export type LinkableContact = { id: string; phone: string | null };

/**
 * What the webhook knows of the contact that owns a number, as it is handed to
 * the database function:
 *  - `resolved: true`: the contacts WERE read, and `contactId` is the answer:
 *    the one contact that owns the number, or null for none or several. The
 *    conversation is set to exactly that, so a client who changed her number,
 *    a number now given to somebody else or a second contact created with the
 *    same phone UNLINKS it.
 *  - `resolved: false`: they could not be read. Nothing is known, so the link
 *    already there is kept (and never wiped).
 */
export type ContactLink =
  { resolved: true; contactId: string | null } | { resolved: false };

/** How one message was recorded. */
export type RecordedMessage = {
  conversationId: string;
  messageId: string;
  /** False: the message was already there (a repeated delivery); nothing moved. */
  inserted: boolean;
};

/**
 * The contact that owns `phone`, or null.
 *
 * Phones in `contacts` are written however a form took them, so they are
 * compared the way an opt-out is (`toE164`). Exactly ONE contact links the
 * conversation: none leaves it unlinked, and several (two contacts with one
 * number) leave it unlinked too, because guessing would show one client the
 * name of another. The screen says which.
 */
export function uniqueContactFor(
  phone: string,
  contacts: readonly LinkableContact[],
): string | null {
  const ids = matchByPhone(phone, [...contacts], toE164);
  return ids.length === 1 ? ids[0]! : null;
}

/** The `media` column of a message that has a file: not copied yet. */
function pendingMedia(message: InboundMessage): MessageMedia | null {
  if (!message.media) return null;
  return {
    path: null,
    mime: message.media.mime,
    size: null,
    sha256: message.media.sha256,
    filename: message.media.filename,
    metaMediaId: message.media.metaMediaId,
    state: "pending",
  };
}

/** The first row a `RETURNS TABLE` function answered, as PostgREST gives it. */
function recordedFrom(data: unknown): RecordedMessage | null {
  const row: unknown = Array.isArray(data) ? data[0] : data;
  if (row === null || typeof row !== "object") return null;
  const { conversation_id, message_id, inserted } = row as Record<
    string,
    unknown
  >;
  if (
    typeof conversation_id !== "string" ||
    typeof message_id !== "string" ||
    typeof inserted !== "boolean"
  ) {
    return null;
  }
  return { conversationId: conversation_id, messageId: message_id, inserted };
}

/**
 * Records one inbound message. Throws when the database refuses it or answers
 * with something that is not a recorded message, so the caller can log it;
 * `contact` says what the contacts said about the number (see `ContactLink`).
 */
export async function recordInboundMessage(
  db: Db,
  message: InboundMessage,
  contact: ContactLink,
): Promise<RecordedMessage> {
  // All eleven arguments, `null` and never `undefined` (JSON drops a key set to
  // `undefined`, and PostgREST finds the function by the names it is sent).
  const { data, error } = await db.rpc("record_whatsapp_inbound", {
    p_phone: message.phone,
    p_provider_id: message.providerId,
    p_kind: message.kind,
    p_body: message.body,
    p_media: pendingMedia(message),
    p_reply_to_provider_id: message.replyToProviderId,
    p_profile_name: message.profileName,
    p_contact_id: contact.resolved ? contact.contactId : null,
    p_contact_resolved: contact.resolved,
    p_sent_at: message.sentAt,
    p_preview: messagePreview(message.kind, message.body),
  });
  if (error) throw new Error(error.message);
  const recorded = recordedFrom(data);
  if (!recorded) {
    throw new Error("the inbox function answered no recorded message");
  }
  return recorded;
}

/** The contacts that have a phone, to link a conversation. Null when they cannot be read. */
async function readLinkableContacts(db: Db): Promise<LinkableContact[] | null> {
  try {
    return await readAllPages<LinkableContact>(
      "[webhooks/whatsapp] inbox contacts",
      (from, to) =>
        db
          .from("contacts")
          .select("id, phone")
          .not("phone", "is", null)
          .order("id", { ascending: true })
          .range(from, to),
    );
  } catch (err) {
    // The messages are still stored, unlinked: a name on the screen is worth
    // less than the message.
    console.error(
      "[webhooks/whatsapp] could not read the contacts to link conversations:",
      loggable(err),
    );
    return null;
  }
}

/** What one payload's inbound messages came to. */
export type InboundSummary = {
  /** Messages that went in now. */
  stored: number;
  /** Messages that were already there (Meta delivered them again). */
  repeated: number;
  /** Messages with no usable id or sender number: nothing to file them under. */
  unreadable: number;
  /** Messages the database refused; logged by id. */
  failed: number;
  /** The new messages that carry a file still to be copied. */
  mediaMessageIds: string[];
  /**
   * The new messages that may earn the automatic welcome: the first of each
   * conversation in this payload, of a kind a person writes (`welcome.ts`
   * decides the rest, after the answer; with the welcome switched off nothing
   * is done with them).
   */
  welcomeCandidates: WelcomeCandidate[];
};

/** The entries of a `value.messages`, as Meta sent them. */
function rawMessages(value: unknown): unknown[] {
  if (value === null || typeof value !== "object") return [];
  const messages = (value as { messages?: unknown }).messages;
  return Array.isArray(messages) ? messages : [];
}

/** How many messages a `value.messages` holds, as Meta sent it. */
function rawCount(value: unknown): number {
  return rawMessages(value).length;
}

/**
 * The numbers that said STOP or BAJA anywhere in this payload, typed or
 * pressed (`isOptOutMessage`, the webhook's own rule), whether or not that
 * message could be stored. None of them is a welcome candidate: the webhook
 * records the opt-out BEFORE this runs, but if that write failed, the STOP
 * list and the contact would not know yet, and `welcome.ts` only reads the
 * candidate's own text (the first message of the payload, "Hola" before a
 * "BAJA", say).
 */
function optOutPhones(values: readonly unknown[]): Set<string> {
  const phones = new Set<string>();
  for (const value of values) {
    for (const raw of rawMessages(value)) {
      if (!isOptOutMessage(raw)) continue;
      const phone = senderPhoneOf(raw);
      if (phone) phones.add(phone);
    }
  }
  return phones;
}

/**
 * Records every inbound message of the `change.value`s of one payload.
 *
 * The contacts are read once, and only when there is a message to file; a
 * failed read leaves every conversation unlinked. A message that fails to
 * record does not stop the ones after it. Never throws.
 */
export async function recordInboundPayload(
  db: Db,
  values: readonly unknown[],
): Promise<InboundSummary> {
  const summary: InboundSummary = {
    stored: 0,
    repeated: 0,
    unreadable: 0,
    failed: 0,
    mediaMessageIds: [],
    welcomeCandidates: [],
  };

  const messages: InboundMessage[] = [];
  for (const value of values) {
    const read = readInboundMessages(value);
    messages.push(...read);
    summary.unreadable += Math.max(0, rawCount(value) - read.length);
  }
  // Said out loud by the webhook (once per payload, for the messages that name
  // no number: its opt-out block); counted here for whoever wants the figure.
  if (messages.length === 0) return summary;

  const contacts = await readLinkableContacts(db);

  const welcomable = new Set<string>();
  const optedOut = optOutPhones(values);
  for (const message of messages) {
    try {
      const contact: ContactLink = contacts
        ? {
            resolved: true,
            contactId: uniqueContactFor(message.phone, contacts),
          }
        : { resolved: false };
      const recorded = await recordInboundMessage(db, message, contact);
      if (!recorded.inserted) {
        summary.repeated += 1;
        continue;
      }
      summary.stored += 1;
      if (message.media) summary.mediaMessageIds.push(recorded.messageId);
      // The FIRST new message of a conversation in this payload: the rest of a
      // burst are not welcomed, and `welcome.ts` looks at the history again.
      // A number that says STOP or BAJA anywhere in the payload is not
      // welcomed at all (see `optOutPhones`).
      if (
        isWelcomeKind(message.kind) &&
        !optedOut.has(message.phone) &&
        !welcomable.has(recorded.conversationId)
      ) {
        welcomable.add(recorded.conversationId);
        summary.welcomeCandidates.push({
          conversationId: recorded.conversationId,
          messageId: recorded.messageId,
          phone: message.phone,
          contactId: contact.resolved ? contact.contactId : null,
          kind: message.kind,
          body: message.body,
        });
      }
    } catch (err) {
      summary.failed += 1;
      console.error(
        `[webhooks/whatsapp] could not store inbound message ${message.providerId}:`,
        err instanceof Error ? err.message : "unknown error",
      );
    }
  }
  return summary;
}

/** The most an error text of Meta's may weigh once stored (code points). */
const STATUS_ERROR_MAX = 300;

/**
 * Moves a message the dashboard sent forward, when `providerId` is one of
 * them. `from` is the list of states the new one may follow (the webhook's
 * `PRECEDING_STATES`), so the database itself refuses a step backwards and two
 * callbacks landing at once cannot undo each other.
 *
 * True means the message is one of the inbox's and moved; false means unknown
 * to it, already further on, or not an advance, and the caller goes on to the
 * next place a provider id may live. Throws on a database error.
 */
export async function recordInboxStatus(
  db: Db,
  providerId: string,
  state: { next: string; from: readonly string[]; error: string },
): Promise<boolean> {
  const failed = state.next === "failed";
  const { data, error } = await db
    .from("whatsapp_messages")
    .update({
      status: state.next,
      ...(failed
        ? {
            error: cleanLine(state.error, STATUS_ERROR_MAX) ?? "WhatsApp error",
          }
        : {}),
    })
    .eq("provider_id", providerId)
    .in("status", [...state.from])
    .select("id");
  if (error) throw new Error(error.message);
  return Array.isArray(data) && data.length > 0;
}

/**
 * `work` unless it takes longer than `ms`, in which case this throws and the
 * work is left behind (nothing more is begun on its behalf). A block of the
 * webhook that waits on the database must not be able to hold up the ones
 * after it: the whole route answers 200, and Meta retries a slow answer.
 */
export async function withinDeadline<T>(
  work: Promise<T>,
  ms: number,
  what: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${what}: no answer in ${ms} ms`)),
      ms,
    );
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
    // The loser must never become an unhandled rejection.
    work.catch(() => undefined);
  }
}
