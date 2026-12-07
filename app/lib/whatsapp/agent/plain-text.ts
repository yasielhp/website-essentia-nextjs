/**
 * What counts as plain text for the strings an administrator types into the
 * agent's screens (the prompt, its note, what the agent should have said, a
 * remark on a rating).
 *
 * PURE AND IMPORT-FREE (the screens use it to say the same thing before the
 * server does, and the server is the one that decides).
 *
 * Plain text is a CONTRACT of the screens, not a filter: nothing here escapes
 * or strips anything, and nothing here makes text safe to put in HTML. It is
 * always drawn as text. What is refused is what a database or a model would
 * choke on or be misled by:
 *
 *  - control characters: NUL makes Postgres refuse the whole row, and the C0
 *    and C1 controls (escape sequences, the backspace...) have no business in
 *    a sentence. A line break and a tab are allowed only where the field is
 *    `multiline`;
 *  - a lone surrogate half, which JSON can carry and a database cannot store.
 *
 * Line endings are normalised first (`\r\n` and a lone `\r` become `\n`) so a
 * browser on any system sends the same text.
 */

export type PlainTextProblem = "empty" | "too_long" | "characters";

export type PlainTextOptions = {
  /** At most this many characters, counted like Postgres counts them (code points). */
  max: number;
  /** Allow line breaks and tabs. */
  multiline: boolean;
  /** At least one character that is not blank (default true). */
  required?: boolean;
};

export type PlainTextResult =
  { ok: true; text: string } | { ok: false; reason: PlainTextProblem };

// C0 without tab and line feed, DEL and C1.
const CONTROLS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/;
const SINGLE_LINE_CONTROLS = /[\u0000-\u001F\u007F-\u009F]/;
const LONE_SURROGATE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/**
 * Judges a string. A `multiline` text keeps its inner spaces and lines and is
 * judged as it is (the prompt's whitespace is the author's); a single-line one
 * is trimmed. Both reject text that is empty after trimming when `required`.
 */
export function checkPlainText(
  raw: unknown,
  options: PlainTextOptions,
): PlainTextResult {
  if (typeof raw !== "string") return { ok: false, reason: "characters" };
  const normalised = raw.replace(/\r\n?/g, "\n");
  if (
    (options.multiline ? CONTROLS : SINGLE_LINE_CONTROLS).test(normalised) ||
    LONE_SURROGATE.test(normalised)
  ) {
    return { ok: false, reason: "characters" };
  }
  const text = options.multiline ? normalised : normalised.trim();
  if ((options.required ?? true) && text.trim() === "") {
    return { ok: false, reason: "empty" };
  }
  if (Array.from(text).length > options.max) {
    return { ok: false, reason: "too_long" };
  }
  return { ok: true, text };
}
