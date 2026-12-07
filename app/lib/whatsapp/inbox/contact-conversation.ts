import { z } from "zod";
import {
  asInboxAdmin,
  INBOX_CALL_DEADLINE_MS,
} from "@/lib/whatsapp/inbox/admin-call";
import type { InboxReadError, ReadOptions } from "@/lib/whatsapp/inbox/read";

/**
 * Which conversation is a contact's, for the link on her contact's page
 * (`findConversationOfContact`).
 *
 * SERVER ONLY, for administrators only, through the door of `admin-call.ts`,
 * READ ONLY.
 *
 * Until 2026-12-07 this module also read the system's notices to her (the
 * booking history and the campaigns) to draw them between her messages; the
 * owner had those lines taken out of the thread that day, and the read with
 * them.
 */

const rowsOf = <T>(data: unknown): T[] =>
  Array.isArray(data) ? (data as T[]) : [];

const noToken = (accessToken: string | null): boolean =>
  typeof accessToken !== "string" || accessToken.trim() === "";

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
