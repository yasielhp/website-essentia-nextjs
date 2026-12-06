/**
 * Which kinds of file the inbox copies, and what each is called once stored.
 *
 * PURE and importing nothing.
 *
 * A file a stranger sends is data, never something to run: the type it is
 * stored under (and so the type the storage server answers it with) comes from
 * a CLOSED list of the types WhatsApp itself carries, never from the file's
 * name and never from what the sender's client claimed beyond that list. Any
 * other type is kept as opaque bytes (`application/octet-stream`, `.bin`),
 * which a browser downloads and never renders. Of the listed types, only the
 * ones a browser can show without running anything are `inline`; the rest are
 * offered as a download.
 */

export type StoredType = {
  /** The file's extension in the bucket, lower case, no dot. */
  ext: string;
  /** Safe to draw in the page (an image, a sound, a PDF) rather than download. */
  inline: boolean;
};

/** What WhatsApp carries (Cloud API, "Supported media types"). */
const TYPES: Record<string, StoredType> = {
  "image/jpeg": { ext: "jpg", inline: true },
  "image/png": { ext: "png", inline: true },
  "image/webp": { ext: "webp", inline: true },
  "image/gif": { ext: "gif", inline: true },
  "audio/ogg": { ext: "ogg", inline: true },
  "audio/mpeg": { ext: "mp3", inline: true },
  "audio/mp4": { ext: "m4a", inline: true },
  "audio/aac": { ext: "aac", inline: true },
  "audio/amr": { ext: "amr", inline: false },
  "video/mp4": { ext: "mp4", inline: true },
  "video/3gpp": { ext: "3gp", inline: false },
  "application/pdf": { ext: "pdf", inline: true },
  "text/plain": { ext: "txt", inline: false },
  "text/csv": { ext: "csv", inline: false },
  "application/msword": { ext: "doc", inline: false },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
    ext: "docx",
    inline: false,
  },
  "application/vnd.ms-excel": { ext: "xls", inline: false },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {
    ext: "xlsx",
    inline: false,
  },
  "application/vnd.ms-powerpoint": { ext: "ppt", inline: false },
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": {
    ext: "pptx",
    inline: false,
  },
};

/** The type a file of unknown or unlisted type is stored under. */
export const OPAQUE_TYPE = "application/octet-stream";
const OPAQUE: StoredType = { ext: "bin", inline: false };

/** `Audio/OGG; codecs=opus` as `audio/ogg`. */
function baseOf(mime: unknown): string | null {
  if (typeof mime !== "string") return null;
  const base = (mime.split(";")[0] ?? "").trim().toLowerCase();
  return base === "" ? null : base;
}

/**
 * The type a file is stored under: the first of `candidates` that is on the
 * closed list, else the opaque one. Candidates are tried in order (the
 * webhook's word, Meta's media answer, the download's header).
 */
export function storedTypeOf(
  ...candidates: readonly (string | null | undefined)[]
): { mime: string; ext: string; inline: boolean } {
  for (const candidate of candidates) {
    const base = baseOf(candidate);
    if (base && Object.hasOwn(TYPES, base)) {
      return { mime: base, ...TYPES[base]! };
    }
  }
  return { mime: OPAQUE_TYPE, ...OPAQUE };
}

/** Whether a stored type may be drawn in the page instead of downloaded. */
export function isInlineType(mime: string | null | undefined): boolean {
  const base = baseOf(mime);
  return base !== null && Object.hasOwn(TYPES, base) && TYPES[base]!.inline;
}
