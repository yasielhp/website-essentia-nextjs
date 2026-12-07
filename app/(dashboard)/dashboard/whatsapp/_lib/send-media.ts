"use client";

import { authFetch } from "@/lib/client-session";
import {
  OUTGOING_MAX_BYTES,
  readOutgoingFile,
  type OutgoingFile,
} from "@/lib/whatsapp/inbox/outgoing-media";
import type { MediaSendReply } from "@/lib/whatsapp/inbox/media-send";
import {
  choosePhoto,
  fitWithin,
  MAX_PHOTO_SIDE,
  PHOTO_QUALITIES,
  TARGET_PHOTO_BYTES,
} from "./photo-size";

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
 * A photo made light before it is sent (the owner's request, 2026-12-07: no
 * heavy files): drawn again as a JPEG no larger than `MAX_PHOTO_SIDE` on its
 * long side, at the best quality that brings it under a few hundred
 * kilobytes. A photo from a phone weighs 3 to 10 MB; what goes is usually 200
 * to 600 KB, and WhatsApp would make it smaller on its side anyway.
 *
 * Drawing it again also drops what the file carries besides the picture
 * (the place it was taken, the phone), and turns any photo the browser can
 * show (a WebP, an iPhone's HEIC in Safari) into one WhatsApp takes. A
 * transparent PNG gets a white background. If drawing it gained nothing, the
 * original goes. Null when the browser cannot draw it.
 */
export async function preparePhoto(
  file: Blob,
): Promise<{ blob: Blob; from: number } | null> {
  const what = await readPickedFile(file);
  const original = {
    blob: file,
    size: file.size,
    sendable: what?.kind === "image",
  };
  let made: { blob: Blob; size: number }[] = [];
  try {
    const bitmap = await createImageBitmap(file);
    const size = fitWithin(bitmap.width, bitmap.height, MAX_PHOTO_SIDE);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (context) {
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, size.width, size.height);
      context.drawImage(bitmap, 0, 0, size.width, size.height);
      for (const quality of PHOTO_QUALITIES) {
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, "image/jpeg", quality),
        );
        if (!blob) break;
        made = [...made, { blob, size: blob.size }];
        // The best quality under the target is the one: stop there.
        if (blob.size <= TARGET_PHOTO_BYTES) break;
      }
    }
    bitmap.close();
  } catch {
    // The browser cannot draw it: only the original can go, if it is one.
  }
  const chosen = choosePhoto(made, original, OUTGOING_MAX_BYTES);
  return chosen ? { blob: chosen.blob, from: file.size } : null;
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
    // A PDF goes under its own name (the client sees it); a photo's does not matter.
    form.set(
      "file",
      file,
      file instanceof File && file.name ? file.name : "file",
    );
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
