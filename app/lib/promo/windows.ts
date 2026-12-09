import { couponIdSchema } from "@/lib/coupons/input";
import { promoStoredSchema, type PromoModal, type PromoText } from "./schema";

/**
 * The welcome windows as rows of `promo_windows`
 * (`insforge/migrations/20261129_promo_windows.sql`): the columns a row has,
 * the window a row reads as, the columns a save writes, and the one rule two
 * windows that are on must keep, that they never share a moment.
 *
 * PURE and browser-safe: the dashboard's list judges a switch with the same
 * `rangesOverlap` the save refuses with, and this file imports no server
 * module (`coupons-writes.test.ts` follows its imports).
 *
 * A row is read THROUGH THE SCHEMA (`promoStoredSchema`), never trusted as it
 * comes: the table's CHECKs only bound the shape (a name, a delay, a code that
 * looks like one, an object of texts), and what may be SHOWN (plain text, the
 * caps, the button's address) is the schema's to say. A row it refuses is
 * `null`, which the public side skips and the dashboard lists as unreadable.
 * It is the STORED schema, not the save's: a window that is on and that a save
 * would refuse (a capture one with no coupon) still reads, so the card can
 * call it `blocked` and switch it off, and its page opens with its own texts.
 */

/** A row of `promo_windows` as PostgREST answers it: instants are text with their zone. */
export type PromoWindowRow = {
  id: string;
  name: string;
  enabled: boolean;
  coupon_code: string | null;
  delay_seconds: number;
  starts_at: string | null;
  ends_at: string | null;
  /** `{ es, en }`, each language's texts; the schema says what it may hold. */
  content: unknown;
  created_by: string | null;
  created_at: string;
  updated_by: string | null;
  updated_at: string;
};

/** The columns that hold the window itself: what `windowFromRow` reads. */
export type PromoWindowFields = Pick<
  PromoWindowRow,
  | "name"
  | "enabled"
  | "coupon_code"
  | "delay_seconds"
  | "starts_at"
  | "ends_at"
  | "content"
>;

/** The same columns, for a `select` (the order is the table's). */
export const PROMO_WINDOW_FIELDS =
  "name, enabled, coupon_code, delay_seconds, starts_at, ends_at, content";

/** What a save writes of the window: the fields, never the id or the bookkeeping. */
export type PromoWindowWrite = {
  name: string;
  enabled: boolean;
  coupon_code: string | null;
  delay_seconds: number;
  starts_at: string | null;
  ends_at: string | null;
  content: PromoContentRow;
};

/** One language as it is written to the row: a `button` window's four texts and its address, and a `capture` window's two lines more. */
type PromoTextRow = Pick<
  PromoText,
  "eyebrow" | "title" | "body" | "button" | "url"
> &
  Partial<Pick<PromoText, "topLine" | "fineprint">>;

/**
 * What `content` holds in the row. A `button` window is written EXACTLY as it
 * always was (no `kind`, no `topLine`, no `fineprint`): the code that runs in
 * production reads `content` and each language with a STRICT schema, so a row
 * with a key it does not know is unreadable to it (the public route skips it
 * and its card says «No se puede leer»). Only a `capture` window, which that
 * code cannot show anyway, carries the new keys. A window that goes back to
 * `button` is written without them again.
 */
export type PromoContentRow = {
  kind?: "capture";
  es: PromoTextRow;
  en: PromoTextRow;
};

/** One window as the dashboard's list shows it; `window` is null when the row cannot be read. */
export type PromoWindowSummary = {
  id: string;
  name: string;
  /** The version a save of it must name, an instant in UTC with milliseconds. */
  updatedAt: string;
  window: PromoModal | null;
};

/** When a window may show: both ends inclusive, null unbounded. */
export type PromoWindowSpan = {
  startsAt: string | null;
  endsAt: string | null;
};

/**
 * The window a row holds, read through the schema, or null when it is not one
 * (a hand-edited row, a shape an older build wrote, a column of the wrong
 * type). The columns are handed as they came (`unknown`), because a row is
 * data from outside this code. Never throws.
 */
export function windowFromRow(
  row: { [K in keyof PromoWindowFields]?: unknown } | null | undefined,
): PromoModal | null {
  if (!row || typeof row !== "object") return null;
  const parsed = promoStoredSchema.safeParse({
    name: row.name,
    enabled: row.enabled,
    couponCode: row.coupon_code,
    delaySeconds: row.delay_seconds,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    content: row.content,
  });
  return parsed.success ? parsed.data : null;
}

const buttonTextRow = (text: PromoText): PromoTextRow => ({
  eyebrow: text.eyebrow,
  title: text.title,
  body: text.body,
  button: text.button,
  url: text.url,
});

/** `content` as the row holds it (see `PromoContentRow`). */
function contentRow(content: PromoModal["content"]): PromoContentRow {
  if (content.kind === "capture") {
    return {
      kind: "capture",
      es: { ...content.es },
      en: { ...content.en },
    };
  }
  return { es: buttonTextRow(content.es), en: buttonTextRow(content.en) };
}

/**
 * The columns a save writes for a window the schema has already checked (its
 * output: the name and the texts trimmed, the code in capitals, the instants
 * in UTC with milliseconds). Not the id (the database makes it), not who and
 * when (the save adds them from the verified session and its clock).
 */
export function windowToRow(window: PromoModal): PromoWindowWrite {
  return {
    name: window.name,
    enabled: window.enabled,
    coupon_code: window.couponCode,
    delay_seconds: window.delaySeconds,
    starts_at: window.startsAt,
    ends_at: window.endsAt,
    content: contentRow(window.content),
  };
}

/**
 * A bound as milliseconds, with `fallback` for an open end. A bound that is
 * not an instant reads as OPEN too: in a rule that refuses what overlaps, an
 * unknown end must count as "it may reach yours" (refused, said), never as
 * "it reaches nothing" (let through, then refused by the database with no
 * name). The dates a save compares have passed the schema, and the table's
 * are `timestamptz`, so this is only a net.
 */
const boundOf = (text: string | null, fallback: number): number => {
  if (text === null) return fallback;
  const at = Date.parse(text);
  return Number.isNaN(at) ? fallback : at;
};

/**
 * Whether two windows share at least one instant: the rule of the table's
 * `promo_windows_no_overlap`, `tstzrange(start, end, '[]') && ...` with a null
 * bound read as infinite. BOTH ENDS ARE INCLUSIVE, so one window that ends at
 * an instant and another that starts at that very instant DO share it; the
 * form's Canary days never touch (one ends at 23:59:59.999, the next starts at
 * 00:00:00.000). A test applies the migration to a Postgres in memory and holds
 * this function to the constraint's answer on a table of cases.
 */
export function rangesOverlap(a: PromoWindowSpan, b: PromoWindowSpan): boolean {
  return (
    boundOf(a.startsAt, -Infinity) <= boundOf(b.endsAt, Infinity) &&
    boundOf(b.startsAt, -Infinity) <= boundOf(a.endsAt, Infinity)
  );
}

/**
 * The first of `others` (in the order given: the save reads them by start,
 * open starts first) that shares a moment with `span`, or null. The caller
 * passes only the windows that are ON and leaves out the window itself.
 */
export function overlappingWindow<T extends PromoWindowSpan>(
  span: PromoWindowSpan,
  others: readonly T[],
): T | null {
  return others.find((other) => rangesOverlap(span, other)) ?? null;
}

/**
 * A window's id as every lookup wants it (a uuid in lower case, never the nil
 * one), or null: an id that can name no row is answered without a query.
 */
export function parsePromoWindowId(raw: unknown): string | null {
  const parsed = couponIdSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
