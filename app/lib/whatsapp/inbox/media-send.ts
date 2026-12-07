import { z } from "zod";
import {
  isWhatsAppConfigured,
  MEDIA_CAPTION_MAX,
  sendMediaMessage,
  uploadMedia,
  type MediaSend,
  type MediaUpload,
  type MediaUploadResult,
  type TextSendResult,
} from "@/lib/whatsapp/client";
import {
  asInboxAdmin,
  INBOX_MEDIA_DEADLINE_MS,
} from "@/lib/whatsapp/inbox/admin-call";
import { mediaBucket } from "@/lib/whatsapp/inbox/bucket";
import {
  OUTGOING_MAX_BYTES,
  readOutgoingFile,
} from "@/lib/whatsapp/inbox/outgoing-media";
import { scrub } from "@/lib/whatsapp/inbox/plain-text";
import { viewOf } from "@/lib/whatsapp/inbox/read";
import {
  reasonOf,
  settleSend,
  type SendError,
  type SendReply,
} from "@/lib/whatsapp/inbox/send";
import type {
  MessageMedia,
  MessageStatus,
  MessageView,
} from "@/lib/whatsapp/inbox/types";
import { replyWindow } from "@/lib/whatsapp/inbox/window";

/**
 * The team sends a client a PHOTO or an AUDIO from the dashboard, inside the
 * 24 hours Meta gives to answer (the owner's request, 2026-12-07; until then
 * the team answered with text only).
 *
 * SERVER ONLY, administrators only, through the door of `admin-call.ts`. The
 * route `POST /api/dashboard/whatsapp/conversations/<id>/media` is a thin door
 * onto `sendInboxMediaCore`.
 *
 * THE ORDER, and why:
 *
 *  1. the file is judged by its BYTES (`outgoing-media.ts`: a JPEG, a PNG or
 *     one of the audio kinds WhatsApp takes), never by its name or stated
 *     type, and by its weight; the words under a photo are scrubbed like any
 *     text, and an audio takes none;
 *  2. nothing is configured: `not_configured`, before anything is written;
 *  3. the conversation is read and its window judged with the call's one
 *     clock: closed is `window_closed`, and nothing is uploaded anywhere;
 *  4. the file is put in OUR private bucket, in the conversation's folder (the
 *     thread shows it from there, and the retention removes it with the
 *     conversation), then handed to Meta, which answers an id. Neither step
 *     sends anything to the client: a failure of either is a plain `failed`,
 *     the copy is taken out again, and no message was written;
 *  5. the message is written as `sending` BEFORE it leaves, with its file;
 *  6. Meta is asked to send it, and the row is closed and the conversation
 *     moved by `settleSend`, the very code a text and a template use: what a
 *     send came to must not drift between them.
 */

export type MediaSendError = SendError | "unsupported" | "too_large";

export type MediaSendReply =
  | Extract<SendReply, { ok: true }>
  | { ok: false; error: MediaSendError; message?: MessageView };

export type MediaSendInput = {
  conversationId: string;
  bytes: Uint8Array;
  /** The words under a photo or a document; ignored for an audio. */
  caption?: string | null;
  /** A document's name as the file had it; cleaned here, and a plain `Documento.pdf` when missing. */
  filename?: string | null;
};

/** What a test may stand in for. The route passes nothing. */
export type MediaSendDeps = {
  upload?: (file: MediaUpload) => Promise<MediaUploadResult>;
  send?: (send: MediaSend) => Promise<TextSendResult>;
  isConfigured?: () => boolean;
  clock?: () => Date;
  deadlineMs?: number;
  /** The id of the message, which is also its file's name. */
  newId?: () => string;
};

const idSchema = z.uuid();

/** The words under a photo: scrubbed, or null when there are none; `false` when over the limit. */
export function outgoingCaption(raw: unknown): string | null | false {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "string") return false;
  if (raw.length > MEDIA_CAPTION_MAX * 4) return false;
  const { text, truncated } = scrub(raw, {
    max: MEDIA_CAPTION_MAX,
    multiline: true,
  });
  if (truncated) return false;
  const caption = text.replace(/^\n+|\n+$/g, "");
  return caption === "" ? null : caption;
}

/**
 * The name a document goes under: the file's own with no folder, no control
 * character and nothing that is not a letter, a digit or one of `._ -()`,
 * cut at 80 characters, always ending in `.pdf`. A name that leaves nothing
 * is `Documento.pdf`.
 */
export function outgoingFilename(raw: unknown): string {
  const base = typeof raw === "string" ? (raw.split(/[\\/]/).pop() ?? "") : "";
  const stem = base
    .replace(/\.pdf$/i, "")
    .normalize("NFC")
    .replace(/[^\p{L}\p{N}._ ()-]+/gu, "")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 80)
    .trim();
  return `${stem === "" ? "Documento" : stem}.pdf`;
}

export async function sendInboxMediaCore(
  accessToken: string | null,
  input: MediaSendInput,
  deps: MediaSendDeps = {},
): Promise<MediaSendReply> {
  const upload = deps.upload ?? uploadMedia;
  const send = deps.send ?? sendMediaMessage;
  const configured = deps.isConfigured ?? isWhatsAppConfigured;

  const run = await asInboxAdmin(
    accessToken,
    deps.deadlineMs ?? INBOX_MEDIA_DEADLINE_MS,
    "send a file",
    async (call): Promise<MediaSendReply> => {
      if (!idSchema.safeParse(input.conversationId).success) {
        return { ok: false, error: "invalid" };
      }
      const bytes = input.bytes;
      if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
        return { ok: false, error: "invalid" };
      }
      if (bytes.byteLength > OUTGOING_MAX_BYTES) {
        return { ok: false, error: "too_large" };
      }
      const file = readOutgoingFile(bytes);
      if (!file) return { ok: false, error: "unsupported" };
      const caption =
        file.kind === "audio" ? null : outgoingCaption(input.caption);
      if (caption === false) return { ok: false, error: "invalid" };
      const filename =
        file.kind === "document" ? outgoingFilename(input.filename) : null;

      if (!configured()) return { ok: false, error: "not_configured" };

      const conversation = (await call.rows(
        "read the conversation",
        call.db
          .from("whatsapp_conversations")
          .select("id, phone, last_inbound_at")
          .eq("id", input.conversationId)
          .maybeSingle(),
      )) as {
        id: string;
        phone: string;
        last_inbound_at: string | null;
      } | null;
      if (!conversation) return { ok: false, error: "not_found" };
      if (
        conversation.last_inbound_at === null ||
        !replyWindow(conversation.last_inbound_at, call.now).open
      ) {
        return { ok: false, error: "window_closed" };
      }
      const nowIso = call.now.toISOString();

      // Our own copy first: in the conversation's folder, under the id the
      // message will have.
      const messageId = (deps.newId ?? (() => crypto.randomUUID()))();
      const path = `${conversation.id}/${messageId}.${file.ext}`;
      const bucket = mediaBucket(call.storage);
      const { error: storeError } = await call.run(
        "keep the file",
        bucket.upload(
          path,
          new Blob([new Uint8Array(bytes)], { type: file.mime }),
          { contentType: file.mime, upsert: false },
        ),
      );
      if (storeError) {
        console.error(
          "[inbox] send a file: could not keep the copy:",
          storeError.message,
        );
        return { ok: false, error: "failed" };
      }
      /** Takes our copy out again: nothing was sent, so nothing shows it. */
      const forget = async () => {
        try {
          await bucket.remove([path]);
        } catch {
          // The retention removes it with the conversation.
        }
      };

      const uploaded = await call.run(
        "hand the file to WhatsApp",
        upload({
          bytes,
          mime: file.mime,
          filename: filename ?? `${messageId}.${file.ext}`,
        }),
      );
      if (uploaded.status !== "uploaded") {
        await forget();
        if (uploaded.status === "skipped") {
          return { ok: false, error: "not_configured" };
        }
        console.error(
          "[inbox] send a file: WhatsApp did not take the file:",
          reasonOf(uploaded),
        );
        return { ok: false, error: "failed" };
      }

      const media: MessageMedia = {
        path,
        mime: file.mime,
        size: bytes.byteLength,
        sha256: null,
        filename,
        metaMediaId: uploaded.mediaId,
        state: "stored",
      };

      // Written BEFORE it leaves.
      call.wrote = true;
      const { data: written, error: writeError } = await call.run(
        "write the message",
        call.db
          .from("whatsapp_messages")
          .insert({
            id: messageId,
            conversation_id: conversation.id,
            direction: "out",
            author: "team",
            author_user_id: call.admin.userId,
            kind: file.kind,
            body: caption,
            media,
            status: "sending",
          })
          .select("id, created_at")
          .single(),
      );
      const stored = written as { id: string; created_at: string } | null;
      if (writeError || !stored) {
        call.wrote = false;
        await forget();
        console.error(
          "[inbox] send a file: could not write the message:",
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
            kind: file.kind,
            body: caption,
            media,
            status,
            error,
            sent_at: sent ? nowIso : null,
            created_at: stored.created_at,
          },
          call.now,
        );

      const result = await call.run(
        "send to WhatsApp",
        send({
          to: conversation.phone,
          kind: file.kind,
          mediaId: uploaded.mediaId,
          caption,
          filename,
        }),
      );

      return settleSend(
        call,
        {
          stored,
          conversation,
          line: { kind: file.kind, body: caption ?? "" },
          nowIso,
          view,
        },
        result,
      );
    },
    deps.clock,
  );

  if (run.done) return run.value;
  if (run.error === "timeout" && run.wrote) {
    return { ok: false, error: "unconfirmed" };
  }
  return { ok: false, error: run.error };
}
