import { z } from "zod";
import {
  asInboxAdmin,
  INBOX_CALL_DEADLINE_MS,
  INBOX_MEDIA_DEADLINE_MS,
} from "@/lib/whatsapp/inbox/admin-call";
import { isInstant } from "@/lib/whatsapp/inbox/cursor";
import { storeInboundMedia } from "@/lib/whatsapp/inbox/media";
import type { InboxReadError, ReadOptions } from "@/lib/whatsapp/inbox/read";
import {
  CONVERSATION_STATUSES,
  type ConversationStatus,
  type MediaState,
} from "@/lib/whatsapp/inbox/types";

/**
 * What the team does to a conversation besides answering it: open it (which
 * marks it read), close it, open it again, and ask for a file that was not
 * copied to be copied again.
 *
 * SERVER ONLY, for administrators only, through the door of `admin-call.ts`.
 * Each is ONE conditioned write (or a read and one write), so two tabs of the
 * same administrator cannot undo each other's work in the middle.
 *
 * Replies are `{ ok: true, ... }` or `{ ok: false, error }` with the keys of
 * the read side (`forbidden | invalid | not_found | failed | timeout`).
 */

export type InboxStateError = InboxReadError;

export type MarkReadReply =
  /** `marked`: false when a message of hers newer than `seenAt` arrived: it stays unread. */
  { ok: true; marked: boolean } | { ok: false; error: InboxStateError };

const markReadSchema = z.strictObject({
  conversationId: z.uuid(),
  /** The instant of the last message of hers the screen has shown. */
  seenAt: z.string().refine(isInstant).optional(),
});

/**
 * Marks a conversation read: its unread count goes to zero.
 *
 * With `seenAt` (the `at` of the last message of hers the screen drew) the
 * mark lands only if her last message is not newer than that: a message that
 * arrived while the screen was being read must not be marked read without
 * having been seen, and the next poll marks it. Without `seenAt` it is
 * unconditional.
 */
export async function markInboxRead(
  accessToken: string | null,
  input: unknown,
  options: ReadOptions = {},
): Promise<MarkReadReply> {
  const run = await asInboxAdmin(
    accessToken,
    INBOX_CALL_DEADLINE_MS,
    "mark read",
    async (call): Promise<MarkReadReply> => {
      const parsed = markReadSchema.safeParse(input);
      if (!parsed.success) return { ok: false, error: "invalid" };
      const { conversationId, seenAt } = parsed.data;

      call.wrote = true;
      let update = call.db
        .from("whatsapp_conversations")
        .update({ unread_count: 0, updated_at: call.now.toISOString() })
        .eq("id", conversationId);
      if (seenAt) update = update.lte("last_inbound_at", seenAt);
      const hit = await call.rows("mark read", update.select("id"));
      call.wrote = false;
      if (Array.isArray(hit) && hit.length > 0)
        return { ok: true, marked: true };

      // Nothing matched: no such conversation, or a newer message of hers.
      const exists = await call.rows(
        "read the conversation",
        call.db
          .from("whatsapp_conversations")
          .select("id")
          .eq("id", conversationId)
          .maybeSingle(),
      );
      return exists
        ? { ok: true, marked: false }
        : { ok: false, error: "not_found" };
    },
    options.clock,
  );
  return run.done ? run.value : { ok: false, error: run.error };
}

export type SetStatusReply =
  | { ok: true; status: ConversationStatus }
  | { ok: false; error: InboxStateError };

const setStatusSchema = z.strictObject({
  conversationId: z.uuid(),
  status: z.enum(CONVERSATION_STATUSES),
});

/**
 * Closes or reopens a conversation.
 *
 * CLOSING says it is dealt with: the wait for an answer ends (`unanswered_since`
 * and its alert are cleared, so the office is never emailed about it) and what
 * was unread is read. REOPENING only makes it open again: it does not bring
 * the wait back, because nothing says she is still waiting; a new message of
 * hers does that by itself (it reopens the conversation and starts the wait).
 */
export async function setInboxConversationStatus(
  accessToken: string | null,
  input: unknown,
  options: ReadOptions = {},
): Promise<SetStatusReply> {
  const run = await asInboxAdmin(
    accessToken,
    INBOX_CALL_DEADLINE_MS,
    "set the status of a conversation",
    async (call): Promise<SetStatusReply> => {
      const parsed = setStatusSchema.safeParse(input);
      if (!parsed.success) return { ok: false, error: "invalid" };
      const { conversationId, status } = parsed.data;

      const stamp = call.now.toISOString();
      call.wrote = true;
      const hit = await call.rows(
        "set the status",
        call.db
          .from("whatsapp_conversations")
          .update(
            status === "closed"
              ? {
                  status,
                  unanswered_since: null,
                  alerted_at: null,
                  unread_count: 0,
                  updated_at: stamp,
                }
              : { status, updated_at: stamp },
          )
          .eq("id", conversationId)
          .select("id"),
      );
      call.wrote = false;
      return Array.isArray(hit) && hit.length > 0
        ? { ok: true, status }
        : { ok: false, error: "not_found" };
    },
    options.clock,
  );
  return run.done ? run.value : { ok: false, error: run.error };
}

export type RetryMediaReply =
  /** `state`: where the copy of the file stands after the attempt. */
  | { ok: true; state: MediaState | "skipped" }
  | { ok: false; error: InboxStateError };

const retryMediaSchema = z.strictObject({ messageId: z.uuid() });

/**
 * Copies the file of a message again, now: for one still `pending` (nobody
 * has done it yet, or the last try could not finish) and, because an
 * administrator asked, for one that `failed`. A file `stored` or `too_large`
 * is final and is answered `skipped`. The call is given the time a copy
 * needs, not an ordinary call's.
 */
export async function retryInboxMedia(
  accessToken: string | null,
  input: unknown,
  options: ReadOptions = {},
): Promise<RetryMediaReply> {
  const run = await asInboxAdmin(
    accessToken,
    INBOX_MEDIA_DEADLINE_MS,
    "copy a file again",
    async (call): Promise<RetryMediaReply> => {
      const parsed = retryMediaSchema.safeParse(input);
      if (!parsed.success) return { ok: false, error: "invalid" };

      const outcome = await call.run(
        "copy the file",
        storeInboundMedia(call.db, call.storage, parsed.data.messageId, {
          retryFailed: true,
        }),
      );
      if (outcome.state === "skipped") {
        return outcome.reason === "not_found"
          ? { ok: false, error: "not_found" }
          : { ok: true, state: "skipped" };
      }
      return { ok: true, state: outcome.state };
    },
    options.clock,
  );
  return run.done ? run.value : { ok: false, error: run.error };
}
