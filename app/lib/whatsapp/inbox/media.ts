import { createHash } from "node:crypto";
import { after } from "next/server";
import type { getAdminClient } from "@/lib/insforge-admin";
import type { Storage } from "@/lib/supabase-client";
import {
  downloadMedia,
  fetchMediaInfo,
  type MediaInfoResult,
} from "@/lib/whatsapp/client";
import { mediaBucket } from "@/lib/whatsapp/inbox/bucket";
import { storedTypeOf } from "@/lib/whatsapp/inbox/media-types";
import {
  MAX_MEDIA_BYTES,
  MEDIA_STATES,
  type MediaState,
  type MessageMedia,
} from "@/lib/whatsapp/inbox/types";

/**
 * Copies the files clients send into our own private bucket.
 *
 * SERVER ONLY. Meta gives a file's address for five minutes and keeps the file
 * about 30 days, so what arrives is copied at once: the webhook records the
 * message with `media.state = 'pending'` and, after it has answered, hands the
 * message ids here. Whatever does not finish stays `pending` and is picked up
 * again (when somebody opens the message, and by the cron of the inbox), so
 * this takes a MESSAGE ID and reads the row itself: the same call serves all
 * three.
 *
 * What a copy ends as (`media.state`):
 *  - `stored`: the bytes are in the bucket at `<conversation_id>/<message_id>.<ext>`,
 *    `path`, `size` and `sha256` (OURS, hex) filled in;
 *  - `too_large`: over 25 MB (`MAX_MEDIA_BYTES`), by what Meta said or by what
 *    was counted while reading. Never retried;
 *  - `failed`: it will not work however often it is asked (Meta no longer has
 *    the file, an address on a host that is not Meta's, a hash that does not
 *    match what Meta said). Retried only by hand;
 *  - `pending`: it might work later (Meta or the network hiccuped, a credential
 *    is missing, the upload or the write of the row failed). Left as it is.
 *
 * The extension and the type a file is stored under come from a CLOSED list
 * (`media-types.ts`), never from its name or from a header: what a stranger
 * sends is data, and nothing here runs, renders or trusts it. The upload
 * overwrites (`upsert`): the key is the message's, so a retry after a run that
 * got as far as the bucket must not collide with itself.
 *
 * Nothing here throws, and no log line carries the file's address (its query
 * holds a token) or its name.
 */

type Db = ReturnType<typeof getAdminClient>["database"];

export type MediaOutcome =
  | { state: "stored"; path: string }
  | { state: "too_large" }
  | { state: "failed"; reason: string }
  | { state: "pending"; reason: string }
  | { state: "skipped"; reason: "not_found" | "no_media" | "not_waiting" };

/** The states a call may take a file from. `too_large` and `stored` are final. */
const RETRYABLE: readonly MediaState[] = ["pending", "failed"];

function isMediaState(value: unknown): value is MediaState {
  return (MEDIA_STATES as readonly unknown[]).includes(value);
}

/** The `media` column as stored, or null when it is not one this module can use. */
function readMedia(value: unknown): MessageMedia | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const media = value as Record<string, unknown>;
  const text = (key: string): string | null =>
    typeof media[key] === "string" ? (media[key] as string) : null;
  const id = text("metaMediaId");
  if (!id || !isMediaState(media.state)) return null;
  return {
    path: text("path"),
    mime: text("mime"),
    size:
      typeof media.size === "number" && Number.isFinite(media.size)
        ? media.size
        : null,
    sha256: text("sha256"),
    filename: text("filename"),
    metaMediaId: id,
    state: media.state,
  };
}

/** The SHA-256 of `bytes` in the three ways a hash is written. */
function digestsOf(bytes: Uint8Array): {
  hex: string;
  base64: string;
  base64url: string;
} {
  const digest = createHash("sha256").update(bytes).digest();
  return {
    hex: digest.toString("hex"),
    base64: digest.toString("base64"),
    base64url: digest.toString("base64url"),
  };
}

/**
 * Whether `claimed` (what Meta said the hash is) is the hash of `bytes`. Nobody
 * has seen the format of a real answer of the account (the webhook and the
 * media endpoint are documented as a plain "hash"), so hex, base64 and
 * base64url are all taken for it; padding is ignored. A claim that is none of
 * them is simply a mismatch.
 */
export function matchesHash(bytes: Uint8Array, claimed: string): boolean {
  const { hex, base64, base64url } = digestsOf(bytes);
  const unpadded = claimed.replace(/=+$/, "");
  return (
    claimed.toLowerCase() === hex ||
    unpadded === base64.replace(/=+$/, "") ||
    unpadded === base64url
  );
}

/** A write of the row's `media` conditioned on the state it was read in. */
async function writeMedia(
  db: Db,
  messageId: string,
  expected: MediaState,
  media: MessageMedia,
): Promise<"written" | "lost" | "error"> {
  const { data, error } = await db
    .from("whatsapp_messages")
    .update({ media })
    .eq("id", messageId)
    .eq("media->>state", expected)
    .select("id");
  if (error) {
    console.error(
      `[inbox media] could not record the copy of ${messageId}:`,
      error.message,
    );
    return "error";
  }
  // Somebody else (a repeated run, the cron) moved it first: theirs stands.
  return Array.isArray(data) && data.length > 0 ? "written" : "lost";
}

/** Ends a copy for good (`failed` or `too_large`) and says so. */
async function giveUp(
  db: Db,
  messageId: string,
  expected: MediaState,
  media: MessageMedia,
  state: "failed" | "too_large",
  reason: string,
  size: number | null = null,
): Promise<MediaOutcome> {
  const written = await writeMedia(db, messageId, expected, {
    ...media,
    state,
    ...(size !== null ? { size } : {}),
  });
  // A write that did not land leaves it as it was: pending, to be tried again.
  if (written === "error") return { state: "pending", reason: "record_failed" };
  if (state === "too_large") return { state: "too_large" };
  console.warn(`[inbox media] ${messageId} cannot be copied: ${reason}`);
  return { state: "failed", reason };
}

/** Copies the file of one message. Never throws. */
export async function storeInboundMedia(
  db: Db,
  storage: Storage,
  messageId: string,
  options: { retryFailed?: boolean } = {},
): Promise<MediaOutcome> {
  try {
    const { data, error } = await db
      .from("whatsapp_messages")
      .select("id, conversation_id, media")
      .eq("id", messageId)
      .maybeSingle();
    if (error) return { state: "pending", reason: "read_failed" };
    if (!data) return { state: "skipped", reason: "not_found" };

    const row = data as { conversation_id?: unknown; media?: unknown };
    const media = readMedia(row.media);
    if (!media || typeof row.conversation_id !== "string") {
      return { state: "skipped", reason: "no_media" };
    }
    const taking: MediaState[] = options.retryFailed
      ? [...RETRYABLE]
      : ["pending"];
    if (!taking.includes(media.state)) {
      return { state: "skipped", reason: "not_waiting" };
    }
    const expected = media.state;
    const conversationId = row.conversation_id;

    const info: MediaInfoResult = await fetchMediaInfo(media.metaMediaId);
    if (info.status === "not_configured") {
      return { state: "pending", reason: "not_configured" };
    }
    if (info.status === "gone") {
      return giveUp(db, messageId, expected, media, "failed", "gone");
    }
    if (info.status === "failed") {
      return info.retryable
        ? { state: "pending", reason: "info_failed" }
        : giveUp(db, messageId, expected, media, "failed", "info_refused");
    }
    if (info.fileSize !== null && info.fileSize > MAX_MEDIA_BYTES) {
      return giveUp(
        db,
        messageId,
        expected,
        media,
        "too_large",
        "too_large",
        info.fileSize,
      );
    }

    const download = await downloadMedia(info.url, {
      maxBytes: MAX_MEDIA_BYTES,
    });
    if (download.status === "not_configured") {
      return { state: "pending", reason: "not_configured" };
    }
    if (download.status === "too_large") {
      return giveUp(db, messageId, expected, media, "too_large", "too_large");
    }
    if (download.status === "failed") {
      return download.retryable
        ? { state: "pending", reason: "download_failed" }
        : giveUp(db, messageId, expected, media, "failed", "download_refused");
    }

    const bytes = download.bytes;
    // Every hash Meta gave (the webhook's, the media answer's) must be the
    // file's own: a copy that is not what Meta says it sent is not kept.
    const claimed = [media.sha256, info.sha256].filter(
      (hash): hash is string => typeof hash === "string" && hash !== "",
    );
    if (claimed.some((hash) => !matchesHash(bytes, hash))) {
      return giveUp(db, messageId, expected, media, "failed", "hash_mismatch");
    }

    const type = storedTypeOf(media.mime, info.mimeType, download.contentType);
    const path = `${conversationId}/${messageId}.${type.ext}`;
    const { error: uploadError } = await mediaBucket(storage).upload(
      path,
      new Blob([new Uint8Array(bytes)], { type: type.mime }),
      { contentType: type.mime, upsert: true },
    );
    if (uploadError) {
      console.error(
        `[inbox media] could not upload the copy of ${messageId}:`,
        uploadError.message,
      );
      return { state: "pending", reason: "upload_failed" };
    }

    const written = await writeMedia(db, messageId, expected, {
      ...media,
      path,
      mime: type.mime,
      size: bytes.byteLength,
      sha256: digestsOf(bytes).hex,
      state: "stored",
    });
    if (written === "error") {
      return { state: "pending", reason: "record_failed" };
    }
    return { state: "stored", path };
  } catch (err) {
    console.error(
      `[inbox media] copying ${messageId} failed:`,
      err instanceof Error ? err.message : "unknown error",
    );
    return { state: "pending", reason: "unexpected" };
  }
}

/**
 * Time to START new files in one run. Each file can take the better part of a
 * minute on a bad link (the address, the download), and the function that runs
 * this has a minute in all, so what has not begun when this is spent stays
 * `pending` for the next run instead of being cut in the middle.
 */
export const MEDIA_START_BUDGET_MS = 20_000;

/**
 * Copies the files of `messageIds`, one after another, and stops starting new
 * ones once `budgetMs` has passed. Returns what each came to; the ones not
 * begun are not in the list. Never throws.
 */
export async function storeMediaWithin(
  db: Db,
  storage: Storage,
  messageIds: readonly string[],
  options: { budgetMs?: number; now?: () => number } = {},
): Promise<{ messageId: string; outcome: MediaOutcome }[]> {
  const now = options.now ?? Date.now;
  const budget = options.budgetMs ?? MEDIA_START_BUDGET_MS;
  const started = now();
  const done: { messageId: string; outcome: MediaOutcome }[] = [];
  for (const messageId of messageIds) {
    if (now() - started >= budget) {
      console.warn(
        `[inbox media] out of time: ${messageIds.length - done.length} file(s) stay pending for the next run`,
      );
      break;
    }
    done.push({
      messageId,
      outcome: await storeInboundMedia(db, storage, messageId),
    });
  }
  return done;
}

/** A file younger than this is left to the copy that is still running after its webhook. */
export const PENDING_MIN_AGE_MS = 120_000;
/** Files looked at in one run of the cron: what fits in its time (`MEDIA_START_BUDGET_MS`). */
export const PENDING_BATCH = 25;

/**
 * The ids of the messages whose file is still `pending`, newest first, for the
 * cron to copy again: the webhook's own copy (after its answer) may have been
 * cut off, or Meta may have hiccuped. Younger than `PENDING_MIN_AGE_MS` it is
 * not here (the copy that started with the message is probably still
 * running), and at most `PENDING_BATCH` come back, NEWEST first: a file Meta
 * will never give (it keeps them about 30 days, and answers "gone", which ends
 * as `failed`) must not starve the ones that can still be had. An error is an
 * empty list, said in the log: the next run asks again.
 */
export async function findPendingMedia(
  db: Db,
  now: Date,
  limit: number = PENDING_BATCH,
): Promise<string[]> {
  const youngest = new Date(now.getTime() - PENDING_MIN_AGE_MS).toISOString();
  const { data, error } = await db
    .from("whatsapp_messages")
    .select("id")
    .eq("media->>state", "pending")
    .lte("created_at", youngest)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) {
    console.error(
      "[inbox media] could not look for pending files:",
      error.message,
    );
    return [];
  }
  return ((data ?? []) as { id: string }[]).map((row) => row.id);
}

/**
 * Runs `work` after the response has gone, when there is a request to hang it
 * on (`after()` of `next/server`, the platform's `waitUntil`), so the 200 Meta
 * waits for does not wait for a download. Outside a request (a test, a
 * script) it runs to the end first, as `deliverAfterResponse` of the account
 * e-mails does. Never throws.
 */
export async function afterResponse(work: () => Promise<void>): Promise<void> {
  const running = work().catch((err: unknown) => {
    console.error(
      "[inbox media] background copy failed:",
      err instanceof Error ? err.message : "unknown error",
    );
  });
  try {
    after(running);
  } catch {
    await running;
  }
}

/** Hands the files of new messages to the platform to be copied after the answer. */
export function scheduleMediaStorage(
  db: Db,
  storage: Storage,
  messageIds: readonly string[],
): Promise<void> {
  if (messageIds.length === 0) return Promise.resolve();
  return afterResponse(async () => {
    await storeMediaWithin(db, storage, messageIds);
  });
}
