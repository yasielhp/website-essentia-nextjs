/**
 * The cursor of the list of conversations: where the next page starts.
 *
 * PURE. The list is ordered by `last_message_at`, newest first (a conversation
 * with none last), and by id to break a tie, so a page starts "after" the pair
 * of the last row of the one before. The cursor is that pair, written as one
 * opaque string the screen hands back untouched.
 *
 * IT COMES FROM THE BROWSER, and it ends up inside a PostgREST `or(...)`
 * filter, where a comma or a parenthesis is syntax. So it is never trusted: it
 * is decoded strictly (exactly two keys, an instant in ISO form or null, a
 * uuid), and anything else is `null`, which the caller answers as invalid.
 * What the filter is built from is what this module re-wrote, never what it was
 * given.
 */

export type ConversationCursor = {
  /** `last_message_at` of the last row, exactly as the database printed it; null when it had none. */
  t: string | null;
  id: string;
};

const INSTANT =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether `value` is an instant as the database prints one, safe to put in a filter. */
export function isInstant(value: unknown): value is string {
  return typeof value === "string" && value.length <= 40 && INSTANT.test(value);
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

export function encodeCursor(cursor: ConversationCursor): string {
  return Buffer.from(
    JSON.stringify({ t: cursor.t, id: cursor.id }),
    "utf8",
  ).toString("base64url");
}

/** The cursor `text` stands for, or null when it is not exactly one. */
export function decodeCursor(text: unknown): ConversationCursor | null {
  if (typeof text !== "string" || text.length === 0 || text.length > 200) {
    return null;
  }
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(text, "base64url").toString("utf8"),
    );
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      return null;
    }
    const keys = Object.keys(parsed).sort();
    if (keys.length !== 2 || keys[0] !== "id" || keys[1] !== "t") return null;
    const { t, id } = parsed as { t: unknown; id: unknown };
    if (!isUuid(id)) return null;
    if (t !== null && !isInstant(t)) return null;
    return { t, id: id.toLowerCase() };
  } catch {
    return null;
  }
}

/**
 * The `or(...)` filter for "the rows after this cursor" in the order
 * `last_message_at` desc (nulls last), `id` desc. Built only from a cursor
 * that `decodeCursor` accepted.
 */
export function afterCursorFilter(cursor: ConversationCursor): string {
  return cursor.t === null
    ? `and(last_message_at.is.null,id.lt.${cursor.id})`
    : `last_message_at.lt.${cursor.t},and(last_message_at.eq.${cursor.t},id.lt.${cursor.id}),last_message_at.is.null`;
}
