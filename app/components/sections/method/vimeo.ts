/**
 * The address of a Vimeo player for the method's video, from the value kept in
 * `METHOD_VIDEO_VIMEO_ID`.
 *
 * Pure. The value is a number (`"1079094689"`), or the number with the «hash»
 * Vimeo asks for a video that is not public (`"1079094689?h=b7ca743ee7"`).
 * Anything else, a whole address included, is not a video here: the answer is
 * `null` and the page shows its photo, so a mistyped constant can never put
 * somebody else's address, or markup, into the page.
 */

const VIMEO_REFERENCE = /^(\d{6,12})(?:\?h=([a-f0-9]{6,20}))?$/i;

/** What the player is asked for: it starts when pressed, with its sound. */
const PLAYER_OPTIONS: [string, string][] = [
  ["autoplay", "1"],
  ["badge", "0"],
  ["autopause", "0"],
  ["title", "0"],
  ["byline", "0"],
  ["portrait", "0"],
];

export function vimeoEmbedSrc(reference: string | null): string | null {
  if (reference === null) return null;
  const match = VIMEO_REFERENCE.exec(reference.trim());
  if (!match) return null;
  const [, id, hash] = match;
  const params = new URLSearchParams();
  // The hash goes first, as Vimeo writes its own addresses.
  if (hash) params.set("h", hash);
  for (const [key, value] of PLAYER_OPTIONS) params.set(key, value);
  return `https://player.vimeo.com/video/${id}?${params.toString()}`;
}
