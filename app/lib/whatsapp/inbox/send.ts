import { z } from "zod";
import {
  isWhatsAppConfigured,
  sendTextMessage,
  type TextSend,
  type TextSendResult,
} from "@/lib/whatsapp/client";
import {
  asInboxAdmin,
  INBOX_SEND_DEADLINE_MS,
  type InboxCall,
  type InboxFailure,
} from "@/lib/whatsapp/inbox/admin-call";
import { UNCONFIRMED_MARK } from "@/lib/whatsapp/inbox/delivery";
import { cleanLine, scrub } from "@/lib/whatsapp/inbox/plain-text";
import { messagePreview } from "@/lib/whatsapp/inbox/preview";
import { viewOf } from "@/lib/whatsapp/inbox/read";
import {
  MESSAGE_BODY_MAX,
  type MessageKind,
  type MessageStatus,
  type MessageView,
} from "@/lib/whatsapp/inbox/types";
import { replyWindow } from "@/lib/whatsapp/inbox/window";

/**
 * The team answers a client from the dashboard: one free-text message, inside
 * the 24 hours Meta gives to do it.
 *
 * SERVER ONLY, for administrators only, through the door of `admin-call.ts`
 * (role check before anything else, one clock, a deadline of 15 seconds: more
 * than Meta's own 10). The Server Action `sendInboxReply`
 * (`app/actions/whatsapp-inbox.ts`) is a thin door onto `sendInboxReplyCore`.
 *
 * THE ORDER IS THE POINT. Whatever happens after Meta has the message, the
 * team must never be told "failed" about a message that went out, and a
 * message must never go out twice by itself:
 *
 *  1. the input is validated (a text over the limit is refused, never cut);
 *  2. nothing is configured: `not_configured`, before anything is written;
 *  3. the conversation is read, and its window judged with the call's ONE
 *     clock: closed is `window_closed`, and Meta is not asked;
 *  4. the message is written as `sending` BEFORE it leaves: if the function
 *     dies from here on, the thread still shows what was being sent (a row
 *     left at `sending` is read as unconfirmed, `delivery.ts`);
 *  5. Meta is asked (`sendTextMessage`, which never throws);
 *  6. the row is closed with ONE update conditioned on `status = 'sending'`:
 *     `sent` with Meta's id (the states arrive under it), or `failed` with the
 *     reason. Error 131047 is `window_closed`. A failure that does not prove
 *     Meta did not take the message (a timeout, a dropped connection, a 5xx)
 *     is `failed` with `[unconfirmed]` and is NEVER resent: the screen says
 *     "we do not know if it arrived" and the team retries by hand;
 *  7. only when it was accepted, the conversation moves: it is answered (the
 *     wait ends, its alert is forgotten), its list line is the reply, and it
 *     is open again if it was closed. Conditioned on her last message being
 *     the one read at the start: a message of hers that came in meanwhile
 *     still waits for an answer, and its line stays on top.
 *
 * If Meta accepted the message and the row cannot be closed (the database
 * went away between the two) the answer is still `ok`: it WAS sent, and the
 * row, left at `sending`, is shown as unconfirmed rather than as a lie. The
 * log says so with the message's id.
 *
 * Steps 6 and 7 are the same for a reply with a TEMPLATE (`template-send.ts`),
 * which is why they live here, in `settleSend` and `moveAfterAccepted`, and
 * not in each: how a send is closed must not drift between the two.
 */

export type SendError =
  | InboxFailure
  | "invalid"
  | "window_closed"
  | "not_found"
  | "unconfirmed"
  | "not_configured";

export type SendReply =
  | { ok: true; message: MessageView }
  | {
      ok: false;
      error: SendError;
      /** The message as it was left, when one was written: the screen can show it failed. */
      message?: MessageView;
    };

/** What a test may stand in for. The Server Action passes nothing. */
export type SendDeps = {
  sendText?: (send: TextSend) => Promise<TextSendResult>;
  isConfigured?: () => boolean;
  clock?: () => Date;
  deadlineMs?: number;
};

const sendInputSchema = z.strictObject({
  conversationId: z.uuid(),
  // A bound on what is even looked at; the real limit is `MESSAGE_BODY_MAX`.
  body: z.string().max(MESSAGE_BODY_MAX * 4),
});

/** The text to send: scrubbed, trimmed, and null when empty or over the limit. */
export function outgoingText(raw: string): string | null {
  const { text, truncated } = scrub(raw, {
    max: MESSAGE_BODY_MAX,
    multiline: true,
  });
  if (truncated) return null;
  const body = text.replace(/^\n+|\n+$/g, "");
  return body === "" ? null : body;
}

/**
 * Whether a text carries a web address, which WhatsApp then draws with its
 * preview (the page's picture and title): that is why a link is worth sending
 * (the owner's «Enlace» of the attach menu, 2026-12-07). Only `http(s)://`, as
 * Meta's own preview takes.
 */
export function hasLink(text: string): boolean {
  return /\bhttps?:\/\/[^\s<>"]{4,}/i.test(text);
}

/** Meta's reason as it is kept: its code and words, on one line, cut short. */
export function reasonOf(result: { error: string; code?: number }): string {
  const text = cleanLine(result.error, 280) ?? "WhatsApp error";
  return typeof result.code === "number" ? `${result.code}: ${text}` : text;
}

/** Closes a `sending` row. One retry: the answer of Meta is already in hand. */
export async function closeMessage(
  call: InboxCall,
  messageId: string,
  patch: Record<string, unknown>,
): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { error } = await call.run(
      "close the message",
      call.db
        .from("whatsapp_messages")
        .update(patch)
        .eq("id", messageId)
        .eq("status", "sending"),
    );
    if (!error) return true;
    console.error(
      `[inbox] send: could not close message ${messageId} (attempt ${attempt + 1}):`,
      error.message,
    );
  }
  return false;
}

/**
 * The conversation after a message of the team was ACCEPTED by Meta (a reply
 * in free text, or a template): it is answered (the wait ends and its alert is
 * forgotten), its list line is that message, and it is open again if it was
 * closed. Conditioned on her last message being the one the call read at the
 * start: a message of hers that came in meanwhile still waits for an answer,
 * and its line stays on top. Never throws; the message WAS sent, so a failure
 * here only costs the list its update, and is logged with the message's id.
 */
export async function moveAfterAccepted(
  call: InboxCall,
  conversation: { id: string; last_inbound_at: string | null },
  messageId: string,
  line: { kind: MessageKind; body: string },
): Promise<void> {
  const nowIso = call.now.toISOString();
  // `last_inbound_at` is conditioned with `eq` when she has written and `is`
  // when she never did (a template that opens a conversation): `eq(col, null)`
  // would compare with the text "null".
  const update = call.db
    .from("whatsapp_conversations")
    .update({
      status: "open",
      unanswered_since: null,
      alerted_at: null,
      last_message_at: nowIso,
      last_message_preview: messagePreview(line.kind, line.body),
      last_message_direction: "out",
      updated_at: nowIso,
    })
    .eq("id", conversation.id);
  const { data: moved, error: moveError } = await call.run(
    "move the conversation",
    (conversation.last_inbound_at === null
      ? update.is("last_inbound_at", null)
      : update.eq("last_inbound_at", conversation.last_inbound_at)
    ).select("id"),
  );
  if (moveError) {
    console.error(
      `[inbox] send: message ${messageId} was sent but its conversation could not be moved:`,
      moveError.message,
    );
  } else if (Array.isArray(moved) && moved.length === 0) {
    // Expected when she wrote again meanwhile. If it ever shows on every
    // reply, the instant read at the start no longer matches the one the
    // database holds, and answered conversations keep waiting: look here.
    console.warn(
      `[inbox] send: conversation ${conversation.id} was not moved after message ${messageId}: her last message is no longer the one read`,
    );
  }
}

/** What a send came to once Meta had answered. */
export type Settled =
  | { ok: true; message: MessageView }
  | {
      ok: false;
      error: "not_configured" | "window_closed" | "unconfirmed" | "failed";
      message: MessageView;
    };

/**
 * Closes the row of a message Meta has answered about, and moves the
 * conversation if it was accepted: the part of a send that is the same for a
 * reply in free text and for a template, in ONE place so the rules of what a
 * send came to cannot drift between them.
 *
 *  - ACCEPTED: the row is `sent` with Meta's id (the delivery states arrive
 *    under it) and the conversation moves. If the row cannot be closed the
 *    answer is still `ok`: it WAS sent, and the row, left at `sending`, reads
 *    as unconfirmed rather than as a lie; the log says so with its id.
 *  - NOT CONFIGURED (`skipped`): failed, nothing left the building.
 *  - THE WINDOW CLOSED (131047, text only): failed, and the screen offers a
 *    template.
 *  - ANY OTHER FAILURE: failed with Meta's reason. One that does not prove
 *    Meta did not take the message (a timeout, a dropped connection, a 5xx) is
 *    marked `[unconfirmed]` and is NEVER sent again by itself.
 */
export async function settleSend(
  call: InboxCall,
  sent: {
    stored: { id: string };
    conversation: { id: string; last_inbound_at: string | null };
    line: { kind: MessageKind; body: string };
    nowIso: string;
    /** The message as the thread shows it in a given state. */
    view: (
      status: MessageStatus,
      error: string | null,
      accepted: boolean,
    ) => MessageView;
  },
  result: TextSendResult,
): Promise<Settled> {
  const { stored, conversation, line, nowIso, view } = sent;

  if (result.status === "sent") {
    const closed = await closeMessage(call, stored.id, {
      status: "sent",
      provider_id: result.providerId,
      sent_at: nowIso,
    });
    if (!closed) {
      console.error(
        `[inbox] send: message ${stored.id} WAS sent to WhatsApp but its row could not be closed; it stays at "sending" and reads as unconfirmed`,
      );
    }
    // The conversation moves only for an accepted message, and only if her
    // last message is still the one read.
    await moveAfterAccepted(call, conversation, stored.id, line);
    return {
      ok: true,
      message: view(closed ? "sent" : "sending", null, closed),
    };
  }

  if (result.status === "skipped") {
    await closeMessage(call, stored.id, {
      status: "failed",
      error: "WhatsApp is not configured",
    });
    return {
      ok: false,
      error: "not_configured",
      message: view("failed", "WhatsApp is not configured", false),
    };
  }

  if (result.status === "window_closed") {
    const error = reasonOf(result);
    await closeMessage(call, stored.id, { status: "failed", error });
    return {
      ok: false,
      error: "window_closed",
      message: view("failed", error, false),
    };
  }

  // A failure. One that does not prove Meta did not take the message is
  // marked, never retried by itself.
  const reason = reasonOf(result);
  const error = result.ambiguous ? `${UNCONFIRMED_MARK} ${reason}` : reason;
  await closeMessage(call, stored.id, { status: "failed", error });
  return {
    ok: false,
    error: result.ambiguous ? "unconfirmed" : "failed",
    message: view("failed", error, false),
  };
}

export async function sendInboxReplyCore(
  accessToken: string | null,
  input: unknown,
  deps: SendDeps = {},
): Promise<SendReply> {
  const sendText = deps.sendText ?? sendTextMessage;
  const configured = deps.isConfigured ?? isWhatsAppConfigured;

  const run = await asInboxAdmin(
    accessToken,
    deps.deadlineMs ?? INBOX_SEND_DEADLINE_MS,
    "send a reply",
    async (call): Promise<SendReply> => {
      const parsed = sendInputSchema.safeParse(input);
      if (!parsed.success) return { ok: false, error: "invalid" };
      const body = outgoingText(parsed.data.body);
      if (body === null) return { ok: false, error: "invalid" };
      const { conversationId } = parsed.data;

      if (!configured()) return { ok: false, error: "not_configured" };

      const conversation = (await call.rows(
        "read the conversation",
        call.db
          .from("whatsapp_conversations")
          .select("id, phone, last_inbound_at")
          .eq("id", conversationId)
          .maybeSingle(),
      )) as {
        id: string;
        phone: string;
        last_inbound_at: string | null;
      } | null;
      if (!conversation) return { ok: false, error: "not_found" };

      // One clock for the whole call: `call.now` judges the window and stamps
      // what is written.
      if (
        conversation.last_inbound_at === null ||
        !replyWindow(conversation.last_inbound_at, call.now).open
      ) {
        return { ok: false, error: "window_closed" };
      }
      const nowIso = call.now.toISOString();

      // Written BEFORE it leaves.
      call.wrote = true;
      const { data: written, error: writeError } = await call.run(
        "write the message",
        call.db
          .from("whatsapp_messages")
          .insert({
            conversation_id: conversation.id,
            direction: "out",
            author: "team",
            author_user_id: call.admin.userId,
            kind: "text",
            body,
            status: "sending",
          })
          .select("id, created_at")
          .single(),
      );
      const stored = written as { id: string; created_at: string } | null;
      if (writeError || !stored) {
        // The database said no: nothing was begun, so nothing may have landed.
        call.wrote = false;
        console.error(
          "[inbox] send: could not write the message:",
          writeError?.message ?? "no row came back",
        );
        return { ok: false, error: "failed" };
      }

      const view = (
        status: MessageStatus,
        error: string | null,
        sent: boolean,
      ): MessageView =>
        viewOf(
          {
            id: stored.id,
            direction: "out",
            author: "team",
            kind: "text",
            body,
            media: null,
            status,
            error,
            sent_at: sent ? nowIso : null,
            created_at: stored.created_at,
          },
          call.now,
        );

      const result = await call.run(
        "send to WhatsApp",
        sendText({
          to: conversation.phone,
          body,
          ...(hasLink(body) ? { previewUrl: true } : {}),
        }),
      );

      return settleSend(
        call,
        { stored, conversation, line: { kind: "text", body }, nowIso, view },
        result,
      );
    },
    deps.clock,
  );

  if (run.done) return run.value;
  // The call ran out of time after a message was written: it may or may not
  // have gone out, which is the unconfirmed case, not a plain timeout.
  if (run.error === "timeout" && run.wrote) {
    return { ok: false, error: "unconfirmed" };
  }
  return { ok: false, error: run.error };
}
