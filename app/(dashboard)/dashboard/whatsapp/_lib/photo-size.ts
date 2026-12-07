/**
 * How small a photo is made before it is sent. PURE.
 */

/**
 * The long side of every photo the team sends: more than a phone's screen
 * shows, and WhatsApp itself sends photos at about this size.
 */
export const MAX_PHOTO_SIDE = 1600;

/** What a photo is brought under: a few hundred kilobytes, not megabytes. */
export const TARGET_PHOTO_BYTES = 800 * 1024;

/** The JPEG qualities tried, best first, until the photo is under the target. */
export const PHOTO_QUALITIES = [0.82, 0.72, 0.6, 0.5] as const;

/**
 * Of the encodings tried (best quality first), the one to send: the first
 * under the target; else the smallest that the server takes; null when none
 * is. And the original instead, when it is a photo the server takes and is no
 * heavier than that choice (drawing it again gained nothing).
 */
export function choosePhoto<T extends { size: number }>(
  made: readonly T[],
  original: (T & { sendable: boolean }) | null,
  limit: number,
): T | null {
  const under = made.find((one) => one.size <= TARGET_PHOTO_BYTES);
  const smallest = [...made].sort((a, b) => a.size - b.size)[0];
  const best =
    under ?? (smallest && smallest.size <= limit ? smallest : undefined);
  if (
    original &&
    original.sendable &&
    original.size <= limit &&
    (!best || original.size <= best.size)
  ) {
    return original;
  }
  return best ?? null;
}

/** `width` x `height` scaled down to fit `max` on its long side; never up. */
export function fitWithin(
  width: number,
  height: number,
  max: number,
): { width: number; height: number } {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const long = Math.max(w, h);
  if (long <= max) return { width: w, height: h };
  const scale = max / long;
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  };
}

/** A file's weight as a person reads it: `812 KB`, `1,4 MB`. */
export function formatWeight(bytes: number, locale: "es" | "en"): string {
  const format = (value: number, digits: number) =>
    new Intl.NumberFormat(locale === "es" ? "es-ES" : "en-GB", {
      maximumFractionDigits: digits,
    }).format(value);
  if (bytes < 1024 * 1024) {
    return `${format(Math.max(1, Math.round(bytes / 1024)), 0)} KB`;
  }
  return `${format(bytes / (1024 * 1024), 1)} MB`;
}
