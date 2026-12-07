import { z } from "zod";
import {
  asInboxAdmin,
  INBOX_CALL_DEADLINE_MS,
  type InboxCall,
} from "@/lib/whatsapp/inbox/admin-call";
import { cleanLine } from "@/lib/whatsapp/inbox/plain-text";
import type { InboxReadError, ReadOptions } from "@/lib/whatsapp/inbox/read";
import type { ContextLine } from "@/lib/whatsapp/inbox/types";
import { toCampaignPhone } from "@/lib/whatsapp/phone";

/**
 * What the system already told the person of a conversation, to read next to
 * what she answers (`readThreadContext`), and which conversation is hers, for
 * the link on her contact's page (`findConversationOfContact`).
 *
 * SERVER ONLY, for administrators only, through the door of `admin-call.ts`,
 * READ ONLY. A route of its own (not part of the thread's read) polls the
 * context slowly: it is several queries, it is a nicety, and a failure of it
 * must never take the thread down with it.
 *
 * THE CONTEXT, from the two places the system keeps what it sent:
 *
 *  - the HISTORY OF HER BOOKINGS (`booking_events` of the bookings that belong
 *    to her contact): the notices that went to HER, by WhatsApp (the entry's
 *    recipient is this conversation's number) or by email (her contact's
 *    address), and only those that left (`sent`, `delivered`, `read`). The
 *    history also holds what went to the professionals and what was skipped or
 *    failed: none of that is hers to see in her thread;
 *  - the CAMPAIGNS that wrote to her number on WhatsApp (`campaign_recipients`
 *    by phone, with the campaign's name), the ones that left.
 *
 * WHAT IT NEVER CARRIES: the payload of an entry (the template's name and its
 * parameters), provider ids, errors, a campaign's template or body: only the
 * line the history kept (its `summary`, written when the notice went: for an
 * email the subject she saw, for a WhatsApp notice the message as it went out,
 * which is the system's own sentence to her with her booking in it, the same
 * the booking's history shows to an administrator) or the campaign's name,
 * when, by which channel and how far it got. Both are the centre's own words,
 * never hers, and are drawn as plain text.
 *
 * Without a contact there is no booking history to read: the campaigns, which
 * are found by number, still show. A conversation is read as of its latest
 * lines: at most `CONTEXT_LINES` come back, oldest first.
 */

/** The most lines one read gives. */
export const CONTEXT_LINES = 40;
/** What is read of each source before the lines are chosen. */
const EVENTS_READ = 200;
const BOOKINGS_READ = 100;
const RECIPIENTS_READ = 60;

export type ContextReply =
  { ok: true; lines: ContextLine[] } | { ok: false; error: InboxReadError };

const contextInputSchema = z.strictObject({ conversationId: z.uuid() });

const rowsOf = <T>(data: unknown): T[] =>
  Array.isArray(data) ? (data as T[]) : [];

const noToken = (accessToken: string | null): boolean =>
  typeof accessToken !== "string" || accessToken.trim() === "";

type EventRow = {
  id: string;
  channel: string;
  status: string;
  summary: string | null;
  recipient: string | null;
  created_at: string;
};

type RecipientRow = {
  id: string;
  campaign_id: string;
  status: string;
  sent_at: string | null;
};

const LEFT = ["sent", "delivered", "read"] as const;
type Left = (typeof LEFT)[number];
const isLeft = (status: string): status is Left =>
  (LEFT as readonly string[]).includes(status);

/** What the booking history says of how far a notice got, or null when it did not leave. */
const eventStatus = (status: string): Left | null =>
  isLeft(status) ? status : null;

/** What a campaign's row says of how far its message got: opened and clicked are read. */
function campaignStatus(status: string): Left | null {
  if (status === "sent") return "sent";
  if (status === "delivered") return "delivered";
  if (status === "opened" || status === "clicked") return "read";
  return null;
}

async function bookingLines(
  call: InboxCall,
  conversation: { phone: string; contact_id: string | null },
): Promise<ContextLine[]> {
  if (!conversation.contact_id) return [];

  const contact = (await call.rows(
    "read the contact",
    call.db
      .from("contacts")
      .select("email")
      .eq("id", conversation.contact_id)
      .maybeSingle(),
  )) as { email: string | null } | null;
  const email = contact?.email?.trim().toLowerCase() || null;

  const bookings = rowsOf<{ id: string }>(
    await call.rows(
      "read her bookings",
      call.db
        .from("bookings")
        .select("id")
        .eq("contact_id", conversation.contact_id)
        .order("created_at", { ascending: false })
        .limit(BOOKINGS_READ),
    ),
  );
  if (bookings.length === 0) return [];

  const events = rowsOf<EventRow>(
    await call.rows(
      "read the notices of her bookings",
      call.db
        .from("booking_events")
        .select("id, channel, status, summary, recipient, created_at")
        .in(
          "booking_id",
          bookings.map((row) => row.id),
        )
        .in("channel", ["whatsapp", "email"])
        .in("status", [...LEFT])
        .order("created_at", { ascending: false })
        .limit(EVENTS_READ),
    ),
  );

  const lines: ContextLine[] = [];
  for (const event of events) {
    const status = eventStatus(event.status);
    const title = cleanLine(event.summary, 200);
    if (!status || !title || typeof event.recipient !== "string") continue;
    // Only what went to HER: the history also holds what went to the
    // professionals and to the office.
    if (event.channel === "whatsapp") {
      if (toCampaignPhone(event.recipient) !== conversation.phone) continue;
    } else if (event.channel === "email") {
      if (!email || event.recipient.trim().toLowerCase() !== email) continue;
    } else {
      continue;
    }
    lines.push({
      id: `booking:${event.id}`,
      at: event.created_at,
      source: "booking",
      channel: event.channel,
      title,
      status,
    });
  }
  return lines;
}

async function campaignLines(
  call: InboxCall,
  phone: string,
): Promise<ContextLine[]> {
  const recipients = rowsOf<RecipientRow>(
    await call.rows(
      "read the campaigns that wrote to her",
      call.db
        .from("campaign_recipients")
        .select("id, campaign_id, status, sent_at")
        .eq("phone", phone)
        .in("status", ["sent", "delivered", "opened", "clicked"])
        .not("sent_at", "is", null)
        .order("sent_at", { ascending: false })
        .limit(RECIPIENTS_READ),
    ),
  );
  if (recipients.length === 0) return [];

  const campaigns = rowsOf<{ id: string; name: string; channel: string }>(
    await call.rows(
      "read the names of those campaigns",
      call.db
        .from("campaigns")
        .select("id, name, channel")
        .in("id", [...new Set(recipients.map((row) => row.campaign_id))]),
    ),
  );
  const byId = new Map(campaigns.map((campaign) => [campaign.id, campaign]));

  const lines: ContextLine[] = [];
  for (const row of recipients) {
    const campaign = byId.get(row.campaign_id);
    const status = campaignStatus(row.status);
    const title = cleanLine(campaign?.name, 120);
    // A row with a phone is a WhatsApp send; the channel is checked all the same.
    if (!campaign || campaign.channel !== "whatsapp" || !status || !title) {
      continue;
    }
    if (!row.sent_at) continue;
    lines.push({
      id: `campaign:${row.id}`,
      at: row.sent_at,
      source: "campaign",
      channel: "whatsapp",
      title,
      status,
    });
  }
  return lines;
}

/**
 * The system's notices to the person of a conversation, oldest first, at most
 * `CONTEXT_LINES` (the latest ones).
 */
export async function readThreadContext(
  accessToken: string | null,
  input: unknown,
  options: ReadOptions = {},
): Promise<ContextReply> {
  if (noToken(accessToken)) return { ok: false, error: "forbidden" };
  const run = await asInboxAdmin(
    accessToken,
    INBOX_CALL_DEADLINE_MS,
    "read the context of a thread",
    async (call): Promise<ContextReply> => {
      const parsed = contextInputSchema.safeParse(input);
      if (!parsed.success) return { ok: false, error: "invalid" };

      const conversation = (await call.rows(
        "read the conversation",
        call.db
          .from("whatsapp_conversations")
          .select("id, phone, contact_id")
          .eq("id", parsed.data.conversationId)
          .maybeSingle(),
      )) as { id: string; phone: string; contact_id: string | null } | null;
      if (!conversation) return { ok: false, error: "not_found" };

      const [booking, campaign] = await Promise.all([
        bookingLines(call, conversation),
        campaignLines(call, conversation.phone),
      ]);
      const latest = [...booking, ...campaign]
        .filter((line) => Number.isFinite(Date.parse(line.at)))
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
        .slice(0, CONTEXT_LINES)
        .reverse();
      return { ok: true, lines: latest };
    },
    options.clock,
  );
  return run.done ? run.value : { ok: false, error: run.error };
}

export type ConversationOfContactReply =
  | { ok: true; conversationId: string | null }
  | { ok: false; error: InboxReadError };

const contactInputSchema = z.uuid();

/**
 * The conversation of a contact, for the link on her page: the one with the
 * latest message when there are several (a contact has one number, but a
 * number can be re-linked), or none. A conversation is linked to a contact only
 * when exactly one contact has its number, so a contact whose number is shared
 * has none, and says so.
 */
export async function findConversationOfContact(
  accessToken: string | null,
  contactId: unknown,
  options: ReadOptions = {},
): Promise<ConversationOfContactReply> {
  if (noToken(accessToken)) return { ok: false, error: "forbidden" };
  const run = await asInboxAdmin(
    accessToken,
    INBOX_CALL_DEADLINE_MS,
    "find the conversation of a contact",
    async (call): Promise<ConversationOfContactReply> => {
      const parsed = contactInputSchema.safeParse(contactId);
      if (!parsed.success) return { ok: false, error: "invalid" };
      const found = rowsOf<{ id: string }>(
        await call.rows(
          "read the conversation of the contact",
          call.db
            .from("whatsapp_conversations")
            .select("id")
            .eq("contact_id", parsed.data)
            .order("last_message_at", { ascending: false, nullsFirst: false })
            .limit(1),
        ),
      );
      return { ok: true, conversationId: found[0]?.id ?? null };
    },
    options.clock,
  );
  return run.done ? run.value : { ok: false, error: run.error };
}
