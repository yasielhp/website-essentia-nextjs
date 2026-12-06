import { isInlineType } from "@/lib/whatsapp/inbox/media-types";
import type { MessageView } from "@/lib/whatsapp/inbox/types";

/**
 * How the screen shows the file of a message: PURE.
 *
 * What the browser is asked to do with a file depends on the TYPE the copy is
 * stored under, never on the kind of message, the file's name or what the
 * sender's phone claimed: a "photo" whose stored type is not an image is not
 * put in an `<img>`. Only the closed list of types a browser shows without
 * running anything (`isInlineType`) is drawn in the page; every other type is
 * offered as a file to open or download, and the address that is given for it
 * forces a download.
 */

export type MediaPlan =
  /** Nothing to show: the message has no file. */
  | { kind: "none" }
  /** Drawn in the page, from a signed address resolved when it is drawn. */
  | { kind: "image" | "audio" | "video" }
  /** A file to open (`inline`: a PDF, in a new tab) or to download, asked for with a click. */
  | { kind: "file"; inline: boolean; name: string | null }
  /** Where the copy stands when there is none yet. */
  | { kind: "pending" | "failed" | "too_large" };

/** The family of a stored type: `image`, `audio`, `video`, or the whole type. */
function familyOf(mime: string | null): string {
  if (!mime) return "";
  const base = (mime.split(";")[0] ?? "").trim().toLowerCase();
  const slash = base.indexOf("/");
  return slash === -1 ? base : base.slice(0, slash);
}

export function mediaPlan(media: MessageView["media"]): MediaPlan {
  if (!media) return { kind: "none" };
  if (media.state !== "stored") return { kind: media.state };
  if (isInlineType(media.mime)) {
    const family = familyOf(media.mime);
    if (family === "image" || family === "audio" || family === "video") {
      return { kind: family };
    }
  }
  return {
    kind: "file",
    // A PDF is shown in the browser's viewer; the rest is downloaded.
    inline: isInlineType(media.mime),
    name: media.filename,
  };
}

/** How long a signed address is kept and reused: the server gives 60 seconds, and a spare is left. */
export const MEDIA_URL_KEEP_MS = 45_000;

/** Whether an address obtained at `obtainedAt` is still good at `now`. */
export function isMediaUrlFresh(obtainedAt: number, now: number): boolean {
  return now >= obtainedAt && now - obtainedAt < MEDIA_URL_KEEP_MS;
}
