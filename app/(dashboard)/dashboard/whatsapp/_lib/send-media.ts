"use client";

import { authFetch } from "@/lib/client-session";
import {
  OUTGOING_MAX_BYTES,
  readOutgoingFile,
  type OutgoingFile,
} from "@/lib/whatsapp/inbox/outgoing-media";
import type { MediaSendReply } from "@/lib/whatsapp/inbox/media-send";
import { fitWithin, MAX_PHOTO_SIDE } from "./photo-size";

/**
 * A photo or an audio on its way from the browser to the inbox's route.
 * Browser only (a canvas, a form): the decisions are in the pure modules it
 * uses (`outgoing-media.ts` says what a file is, `photo-size.ts` how small a
 * photo is made).
 */

/** What the file is, read from its first bytes: the same judge the server uses. */
export async function readPickedFile(file: Blob): Promise<OutgoingFile | null> {
  try {
    return readOutgoingFile(
      new Uint8Array(await file.slice(0, 512).arrayBuffer()),
    );
  } catch {
    return null;
  }
}

/**
 * A photo small enough to send: as it is when it already fits, else drawn
 * again as a JPEG no larger than `MAX_PHOTO_SIDE` on its long side. A photo
 * straight from a phone weighs more than the host lets through, and WhatsApp
 * makes it smaller on its side anyway. Null when the browser cannot draw it.
 */
export async function photoToSend(file: Blob): Promise<Blob | null> {
  if (file.size <= OUTGOING_MAX_BYTES * 0.75) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const size = fitWithin(bitmap.width, bitmap.height, MAX_PHOTO_SIDE);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    bitmap.close();
    for (const quality of [0.85, 0.7, 0.55]) {
      const made = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", quality),
      );
      if (made && made.size <= OUTGOING_MAX_BYTES) return made;
    }
    return null;
  } catch {
    return null;
  }
}

/** The route's answer, held to its shape: anything else is "no answer". */
function readReply(value: unknown): MediaSendReply | null {
  if (typeof value !== "object" || value === null) return null;
  const reply = value as { ok?: unknown; error?: unknown; message?: unknown };
  if (reply.ok === true && typeof reply.message === "object" && reply.message) {
    return value as MediaSendReply;
  }
  if (reply.ok === false && typeof reply.error === "string") {
    return value as MediaSendReply;
  }
  // The door's own refusal (`{ error: "forbidden" }`).
  if (reply.ok === undefined && reply.error === "forbidden") {
    return { ok: false, error: "forbidden" };
  }
  return null;
}

/**
 * Sends the file. The answer is the route's, or null when none came (the
 * connection dropped, the host cut the request): nobody knows then whether it
 * went out, and the screen says to look at the conversation.
 */
export async function postMedia(
  conversationId: string,
  file: Blob,
  caption: string | null,
): Promise<MediaSendReply | null> {
  try {
    const form = new FormData();
    form.set("file", file, "file");
    if (caption) form.set("caption", caption);
    const response = await authFetch(
      `/api/dashboard/whatsapp/conversations/${encodeURIComponent(conversationId)}/media`,
      { method: "POST", body: form, cache: "no-store" },
    );
    return readReply(await response.json().catch(() => null));
  } catch {
    return null;
  }
}
