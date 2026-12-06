/**
 * Plain text from a stranger, made safe to store and to draw.
 *
 * PURE and importing nothing: the screens of the inbox load it in the browser.
 *
 * What a client sends reaches the database through a webhook that must answer
 * 200 whatever happens (Meta does not send a message again once it has been
 * acknowledged), so ONE odd character must never be able to make the insert
 * fail. Postgres refuses NUL in a `text` or `jsonb` value, and PostgREST refuses
 * a lone surrogate in JSON; both are removed or replaced here, and so is
 * everything that could make a line of the dashboard read as something it is
 * not (bidirectional overrides, invisible spacers, control characters).
 *
 * Every cap counts CODE POINTS, not `.length`: the database counts characters
 * (`char_length`), and cutting a UTF-16 string in the middle of an emoji would
 * create the very lone surrogate this file exists to remove.
 */

/** U+FFFD, the character that stands for one that could not be read. */
const REPLACEMENT = String.fromCodePoint(0xfffd);

/** U+200B, U+2060 and U+FEFF: they print nothing, so a "name" of them looks empty. */
const INVISIBLE = new Set([0x200b, 0x2060, 0xfeff]);

type ScrubOptions = {
  /** Most code points kept. */
  max: number;
  /**
   * Line breaks survive (a message body). Off, every run of whitespace,
   * line breaks included, becomes one space (a name, a preview, a filename).
   */
  multiline: boolean;
};

export type Scrubbed = { text: string; truncated: boolean };

/** True for the characters that are removed outright. */
function isRemoved(codePoint: number): boolean {
  // C0 controls but tab and line feed (NUL is the one Postgres refuses), DEL
  // and the C1 controls.
  if (codePoint < 0x20) return codePoint !== 0x09 && codePoint !== 0x0a;
  if (codePoint >= 0x7f && codePoint <= 0x9f) return true;
  // Bidirectional embeddings, overrides and isolates: they reorder what is
  // drawn around them. (The two marks, U+200E and U+200F, stay: they are how
  // Arabic and Hebrew text is written correctly.)
  if (codePoint >= 0x202a && codePoint <= 0x202e) return true;
  if (codePoint >= 0x2066 && codePoint <= 0x2069) return true;
  return INVISIBLE.has(codePoint);
}

function isSurrogate(codePoint: number): boolean {
  return codePoint >= 0xd800 && codePoint <= 0xdfff;
}

/**
 * `raw` scrubbed and cut at `max` code points. Not a string: nothing, with
 * `truncated` false. Never throws.
 *
 * Only the first few times `max` characters of a huge string are looked at.
 */
export function scrub(raw: unknown, options: ScrubOptions): Scrubbed {
  if (typeof raw !== "string") return { text: "", truncated: false };
  const { max, multiline } = options;
  // Removed characters shrink the text, so look at a bit more than `max`. The
  // cut may land inside a pair; the half left over is replaced below.
  const source = raw.length > max * 4 ? raw.slice(0, max * 4) : raw;

  let out = "";
  let kept = 0;
  // A string cut before it was read is a truncated one.
  let truncated = source.length < raw.length;
  let pendingSpace = false;
  let afterCarriageReturn = false;

  // `for...of` walks by code point; a lone surrogate comes out on its own.
  for (const original of source) {
    const codePoint = original.codePointAt(0) ?? 0;
    // Every kind of line break is a line feed; CR LF is one break, not two.
    const lineBreak =
      codePoint === 0x0a ||
      codePoint === 0x0d ||
      codePoint === 0x2028 ||
      codePoint === 0x2029;
    if (codePoint === 0x0a && afterCarriageReturn) {
      afterCarriageReturn = false;
      continue;
    }
    afterCarriageReturn = codePoint === 0x0d;

    if (!lineBreak && isRemoved(codePoint)) continue;

    if (lineBreak || /\s/.test(original)) {
      if (multiline && lineBreak) {
        if (kept >= max) {
          truncated = true;
          break;
        }
        out += "\n";
        kept += 1;
        pendingSpace = false;
      } else {
        pendingSpace = true;
      }
      continue;
    }

    if (pendingSpace) {
      // A single space between words; none at the start or after a break.
      if (kept > 0 && !out.endsWith("\n")) {
        if (kept >= max) {
          truncated = true;
          break;
        }
        out += " ";
        kept += 1;
      }
      pendingSpace = false;
    }

    if (kept >= max) {
      truncated = true;
      break;
    }
    out += isSurrogate(codePoint) ? REPLACEMENT : original;
    kept += 1;
  }

  return {
    text: multiline ? out.replace(/\n{4,}/g, "\n\n\n") : out,
    truncated,
  };
}

/**
 * A line of text: whitespace collapsed to single spaces, trimmed, at most
 * `max` code points; null when nothing is left.
 */
export function cleanLine(raw: unknown, max: number): string | null {
  const { text } = scrub(raw, { max, multiline: false });
  return text.length > 0 ? text : null;
}

/**
 * A message body: line breaks kept (no more than three in a row), trimmed, at
 * most `max` code points; null when nothing is left.
 */
export function cleanBody(raw: unknown, max: number): string | null {
  const { text } = scrub(raw, { max, multiline: true });
  const trimmed = text.replace(/^\n+|\n+$/g, "");
  return trimmed.length > 0 ? trimmed : null;
}
