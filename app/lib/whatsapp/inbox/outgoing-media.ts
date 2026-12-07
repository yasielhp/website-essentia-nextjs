/**
 * What the team may send as a file from the inbox, decided from the file's own
 * BYTES. PURE (the screen uses it too, to refuse a file before uploading it).
 *
 * The name of a file and the type a browser states for it are whatever the
 * person's computer says: neither is trusted. The first bytes say what it is,
 * and only the kinds WhatsApp takes as a photo or an audio are let through:
 *
 *   photo      JPEG, PNG
 *   audio      MP3, M4A (AAC in MP4), AAC, AMR, OGG with the Opus codec
 *   document   PDF (the owner asked for «archivo» in the attach menu,
 *              2026-12-07; the PDF is what a centre sends: a price list, a
 *              preparation sheet)
 *
 * An OGG that is not Opus (Vorbis), a video in an MP4 box, a WebP, a GIF and
 * everything else are refused: WhatsApp would refuse them, or show them as
 * something else.
 */

export type OutgoingKind = "image" | "audio" | "document";

export type OutgoingFile = {
  kind: OutgoingKind;
  /** The type as WhatsApp names it. */
  mime: string;
  ext: string;
};

/**
 * The most a file may weigh: the request goes through a function of the host,
 * which takes 4.5 MB at most. The screen makes a photo smaller before sending
 * it; an audio over this is refused with words.
 */
export const OUTGOING_MAX_BYTES = 4 * 1024 * 1024;

const ascii = (bytes: Uint8Array, from: number, text: string) =>
  bytes.length >= from + text.length &&
  [...text].every((char, i) => bytes[from + i] === char.charCodeAt(0));

const starts = (bytes: Uint8Array, ...values: number[]) =>
  bytes.length >= values.length && values.every((v, i) => bytes[i] === v);

/** Whether `needle` appears in the first `within` bytes. */
function holds(bytes: Uint8Array, needle: string, within: number): boolean {
  const end = Math.min(bytes.length, within) - needle.length;
  for (let at = 0; at <= end; at += 1) {
    if (ascii(bytes, at, needle)) return true;
  }
  return false;
}

/** The brands of an MP4 box that are sound alone. */
const AUDIO_BRANDS = new Set(["M4A ", "M4B ", "M4P "]);

/** What the file is, by its bytes; null when it is not something to send. */
export function readOutgoingFile(bytes: Uint8Array): OutgoingFile | null {
  if (ascii(bytes, 0, "%PDF-")) {
    return { kind: "document", mime: "application/pdf", ext: "pdf" };
  }
  if (starts(bytes, 0xff, 0xd8, 0xff)) {
    return { kind: "image", mime: "image/jpeg", ext: "jpg" };
  }
  if (starts(bytes, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) {
    return { kind: "image", mime: "image/png", ext: "png" };
  }
  if (ascii(bytes, 0, "OggS")) {
    // The codec is named at the start of the first page.
    return holds(bytes, "OpusHead", 128)
      ? { kind: "audio", mime: "audio/ogg", ext: "ogg" }
      : null;
  }
  if (ascii(bytes, 0, "#!AMR\n")) {
    return { kind: "audio", mime: "audio/amr", ext: "amr" };
  }
  if (ascii(bytes, 4, "ftyp") && bytes.length >= 12) {
    const brand = String.fromCharCode(...bytes.slice(8, 12));
    return AUDIO_BRANDS.has(brand)
      ? { kind: "audio", mime: "audio/mp4", ext: "m4a" }
      : null;
  }
  if (ascii(bytes, 0, "ID3")) {
    return { kind: "audio", mime: "audio/mpeg", ext: "mp3" };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0) {
    // A frame of sound with no tag before it. The two "layer" bits tell an
    // MP3 (01) from AAC in its own framing (00).
    const layer = (bytes[1]! >> 1) & 0x03;
    if (layer === 0x01) {
      return { kind: "audio", mime: "audio/mpeg", ext: "mp3" };
    }
    if (layer === 0x00 && (bytes[1]! & 0xf0) === 0xf0) {
      return { kind: "audio", mime: "audio/aac", ext: "aac" };
    }
  }
  return null;
}
