/**
 * How small a photo is made before it is sent. PURE.
 */

/** The long side of a photo that is drawn again: plenty for a phone's screen. */
export const MAX_PHOTO_SIDE = 2000;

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
