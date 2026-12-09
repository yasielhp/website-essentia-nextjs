import { z } from "zod";
import { endBoundSchema, startBoundSchema } from "@/lib/coupons/input";
import { normalizeCouponCode } from "@/lib/coupons/rules";
import { isPromoUrl, PROMO_URL_MAX } from "./url";

/**
 * The promotional window (the modal a visitor sees on entering the website):
 * what the setting holds, as a strict schema, and what makes a language of it
 * complete.
 *
 * PURE and browser-safe, and apart from `save.ts` and `read.ts` on purpose:
 * the page checks the same schema in the browser, and those two import the
 * admin client, which a client bundle must never reach. A test
 * (the promotional window's block of `coupons-writes.test.ts`) follows this
 * file's imports and fails if one ever leads to a server-only module.
 *
 * WHAT IS STORED is one row of `promo_windows` per window (its columns are
 * these fields: `windows.ts` maps one onto the other). The coupon is named by
 * its CODE and not by its id: the public route and the checkout both look a
 * coupon up by code, and the page shows it. A coupon's code can still change
 * until its first use (and not while a window names it: `code_in_window`), so
 * the code saved here can come to name nothing; the public route treats an
 * unknown code as "no window" (`save.ts` refuses to save one, and the page
 * warns when it finds one that stopped existing).
 *
 * PLAIN TEXT, ALWAYS. The site draws these texts as text nodes, never as
 * markup, and the schema refuses (not strips) what could be read as markup:
 * `<` and `>` and every control character, line breaks included. A body is
 * therefore ONE paragraph. It also refuses what cannot be SEEN or is not text
 * at all: the invisible format characters (zero-width spaces, bidirectional
 * overrides, soft hyphens, the byte order mark...) except the joiner emoji
 * need, and a string with a half of a surrogate pair. A refusal tells the
 * administrator which field and why; a silent strip would publish something
 * other than what was typed.
 *
 * A TEXT MAY BE HALF WRITTEN. The stored shape only bounds each text (caps,
 * plain), so an administrator can save the window switched off with a language
 * still empty, and the default of a never-saved setting (empty texts) is a
 * value this very schema accepts. What a language needs to be SHOWN is
 * `isPromoTextComplete`: a title and a button. A language that is not complete
 * is not shown to the visitors who read it, and the page says so; nothing
 * obliges both to be written.
 *
 * WHAT THE BUTTON DOES (decided here, since the design only describes the case
 * with a coupon): with a coupon, it keeps the code and goes on to booking;
 * WITHOUT one, the window is an announcement and the button leads straight to
 * booking, with no code to keep. Either way there is a button, which is why a
 * complete text always has one.
 */

export const PROMO_LOCALES = ["es", "en"] as const;
export type PromoLocale = (typeof PROMO_LOCALES)[number];

/**
 * The two kinds of window. `button` is the one there has always been: text, the
 * coupon's code and a button that goes on to booking (or to an address). A
 * `capture` window asks for an e-mail address instead and sends the coupon's
 * code to it: the code is NEVER in what the public route answers (`public.ts`),
 * the button is the one that sends the address, and `topLine` and `fineprint`
 * (below) are its two extra lines. The kind lives inside `content`, which is
 * only "an object" to the table, so it needs no migration.
 */
export const PROMO_KINDS = ["button", "capture"] as const;
export type PromoKind = (typeof PROMO_KINDS)[number];

/**
 * The most each text may hold, in CODE POINTS (see `codePointLength`), and the
 * longest wait.
 */
export const PROMO_LIMITS = {
  /** The window's own name, for the team (the table's `name` CHECK: 1 to 80). */
  name: 80,
  eyebrow: 60,
  /** A `capture` window's top line («Bienvenida a Essentia»). */
  topLine: 60,
  title: 80,
  body: 400,
  button: 40,
  /** A `capture` window's small print under the form. */
  fineprint: 200,
  /** The address the button leads to (`url.ts`). */
  url: PROMO_URL_MAX,
  delaySeconds: 60,
} as const;

/**
 * How long a text is, in CODE POINTS: what a person counts as characters, what
 * zod's own `.max()` counts, and what the page's counters and its own checks
 * must count too. `.length` counts UTF-16 units, so an emoji is 2 of them: 41
 * emoji read as 82 against an 80 cap and would be refused by a form that
 * counts units and accepted by a server that counts code points (or the other
 * way round). One function, used by the schema, the form's validation and the
 * counters, so the three can never disagree.
 */
export function codePointLength(text: string): number {
  return Array.from(text).length;
}

/**
 * What cannot be in a text: the characters that open and close markup, every
 * control character (tab and line breaks included) and the two Unicode line
 * separators.
 */
const NOT_PLAIN = /[<>\p{Cc}\p{Zl}\p{Zp}]/u;

/**
 * The invisible format characters (category Cf): zero-width spaces and
 * joiners, left-to-right and right-to-left marks, the bidirectional overrides
 * and isolates (which can make a text read as something other than what it
 * says), the soft hyphen, the word joiner U+2060 and the byte order mark
 * U+FEFF. All refused EXCEPT U+200D, the zero-width joiner, which emoji
 * sequences are made of (a person with a job, a family). Tag characters, the
 * ones that spell a regional flag such as England's, are Cf too and are
 * refused with the rest: a flag of that kind is not text a promotional window
 * needs.
 */
const INVISIBLE_FORMAT = /(?!\u{200D})\p{Cf}/u;

/**
 * Whether a text is plain: nothing markup could be made of, nothing invisible
 * in it that could change how it reads, and well formed (no lone half of a
 * surrogate pair, which is not a character and which a database or a
 * serializer may refuse or replace).
 */
export const isPlainText = (text: string): boolean =>
  text.isWellFormed() && !NOT_PLAIN.test(text) && !INVISIBLE_FORMAT.test(text);

const plainText = (max: number) =>
  z
    .string()
    .trim()
    .refine((text) => codePointLength(text) <= max, "tooLong")
    .refine(isPlainText, "plainTextOnly");

/**
 * The address the button leads to, in one language: none (empty), an address on
 * this site (starts with ONE slash) or a full `https://` one (`url.ts` says
 * exactly which, and it is the same question the route and the browser ask
 * again). Trimmed, capped, and REFUSED when it is none of those, with the reason
 * `urlInvalid`: never cleaned up into another address. An old stored value that
 * has no `url` at all reads as none (`.default("")`), so a window saved before
 * the field existed still reads; saving writes the new shape.
 */
const buttonUrl = z
  .string()
  .trim()
  .refine((text) => codePointLength(text) <= PROMO_LIMITS.url, "tooLong")
  .refine(isPromoUrl, "urlInvalid")
  .default("");

/**
 * What reads as a character on a screen: a letter, a number, punctuation, a
 * symbol or an emoji. Spaces, the format characters and the like are not.
 */
const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}\p{Extended_Pictographic}]/u;

/**
 * Characters that are letters or symbols to Unicode and draw NOTHING: the
 * braille blank U+2800 (a symbol, so `\p{S}` would accept it) and the Hangul
 * fillers (letters). A title made of them looks empty.
 */
const BLANK_LOOKALIKES = /[\u{2800}\u{115F}\u{1160}\u{3164}\u{FFA0}]/gu;

/** Whether a text has at least one character a visitor can see. */
const hasVisibleCharacter = (text: string): boolean =>
  VISIBLE.test(text.trim().replace(BLANK_LOOKALIKES, ""));

/** One language of the window. Any of them may be empty while it is being written. */
export const promoTextSchema = z.strictObject({
  /** The small line above the title; optional. */
  eyebrow: plainText(PROMO_LIMITS.eyebrow),
  title: plainText(PROMO_LIMITS.title),
  body: plainText(PROMO_LIMITS.body),
  button: plainText(PROMO_LIMITS.button),
  /** Where the button leads; empty is the booking page. Not used by a `capture` window. */
  url: buttonUrl,
  /**
   * `capture` windows only: the line above everything. An older stored window
   * has none, which reads as empty (absent, never `undefined` in a place that draws); a `button` window is
   * saved WITHOUT it, so the row keeps the shape the live site reads.
   */
  topLine: plainText(PROMO_LIMITS.topLine).optional(),
  /** `capture` windows only: the small print under the field and the button. */
  fineprint: plainText(PROMO_LIMITS.fineprint).optional(),
});

export type PromoText = z.output<typeof promoTextSchema>;
export type PromoTextKey = keyof PromoText;
export const PROMO_TEXT_KEYS = [
  "eyebrow",
  "title",
  "body",
  "button",
  "url",
  "topLine",
  "fineprint",
] as const satisfies readonly PromoTextKey[];

/**
 * Whether a window is a `capture` one with NO coupon. Switched on, such a
 * window would collect addresses and have no code to send them, so it is
 * never on: the save refuses it (`couponRequired`, `promoModalSchema`), the
 * list's switch refuses it (`save.ts`), the card calls a stored one that is on
 * `blocked`, and the public route never shows it. A stored row that is one
 * still READS (`promoStoredSchema`): it can be switched off and edited.
 */
export function isCaptureWithoutCoupon(window: {
  couponCode: string | null;
  content: { kind?: unknown };
}): boolean {
  return window.content.kind === "capture" && window.couponCode === null;
}

/**
 * What a STORED window reads as: the fields, each bounded, and dates that make
 * sense. It judges nothing about whether the window may be ON: a row a hand
 * edit (or the list's switch of an earlier build) left on with something a
 * save would refuse still reads (and the card says it is `blocked`), so it can
 * be switched off or opened and fixed, never shown as «No se puede leer» with
 * its texts out of reach. The
 * rules of a window that is on live in `promoModalSchema` (the save and the
 * form) and in the switch.
 */
export const promoStoredSchema = z
  .strictObject({
    /**
     * The window's name, for the team only (the list in Settings, the
     * assistants' tools): a visitor never sees it. Plain text like the rest,
     * and never blank: a name of spaces, or of characters that draw nothing,
     * would leave a row of the list with no way to tell it apart
     * (`nameRequired`). The table's CHECK is the floor (1 to 80 once
     * trimmed); this is stricter.
     */
    name: plainText(PROMO_LIMITS.name).refine(
      hasVisibleCharacter,
      "nameRequired",
    ),
    enabled: z.boolean(),
    /** The coupon the window announces, in capitals; null announces without one. */
    couponCode: z
      .string()
      .refine((raw) => normalizeCouponCode(raw) !== null, "invalidCode")
      .transform((raw) => normalizeCouponCode(raw) ?? raw)
      .nullable(),
    /** Seconds after the page loads before the window may appear. */
    delaySeconds: z.number().int().min(0).max(PROMO_LIMITS.delaySeconds),
    /** From and until, as instants in UTC (the form sends Canary days' edges). */
    startsAt: startBoundSchema,
    endsAt: endBoundSchema,
    content: z.strictObject({
      /** Absent in a window saved before kinds existed: a `button` one. */
      kind: z.enum(PROMO_KINDS).optional(),
      es: promoTextSchema,
      en: promoTextSchema,
    }),
  })
  .superRefine((value, ctx) => {
    // The same rule as a coupon's own dates: an end that equals the start is
    // an empty window.
    if (
      value.startsAt !== null &&
      value.endsAt !== null &&
      Date.parse(value.endsAt) <= Date.parse(value.startsAt)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["endsAt"],
        message: "endBeforeStart",
      });
    }
  });

/**
 * What a SAVE accepts (and what the form checks in the browser): a stored
 * window, plus the rules of one that is on. A capture window sends a coupon's
 * code: switched on with none it would collect addresses and have nothing to
 * send them (`couponRequired`, on the coupon). Half written and off is
 * allowed, like a half written text.
 */
export const promoModalSchema = promoStoredSchema.superRefine((value, ctx) => {
  if (value.enabled && isCaptureWithoutCoupon(value)) {
    ctx.addIssue({
      code: "custom",
      path: ["couponCode"],
      message: "couponRequired",
    });
  }
});

/** What the page sends. */
export type PromoModalInput = z.input<typeof promoModalSchema>;
/** What the schema hands the save, and what the setting is once read. */
export type PromoModal = z.output<typeof promoModalSchema>;

/** A field of the form, for the screen to mark when a save names one. */
export type PromoField =
  | "name"
  | "enabled"
  | "couponCode"
  | "delaySeconds"
  | "startsAt"
  | "endsAt"
  | "content.kind"
  | `content.${PromoLocale}.${PromoTextKey}`;

const TOP_FIELDS: ReadonlySet<string> = new Set([
  "name",
  "enabled",
  "couponCode",
  "delaySeconds",
  "startsAt",
  "endsAt",
]);

/** The field of the form an issue's path names, when it names one. */
export function fieldOfPath(
  path: readonly PropertyKey[],
): PromoField | undefined {
  const [head, locale, key] = path;
  if (typeof head !== "string") return undefined;
  if (TOP_FIELDS.has(head)) return head as PromoField;
  if (head === "content" && locale === "kind") return "content.kind";
  if (
    head === "content" &&
    (PROMO_LOCALES as readonly unknown[]).includes(locale) &&
    (PROMO_TEXT_KEYS as readonly unknown[]).includes(key)
  ) {
    return `content.${locale as PromoLocale}.${key as PromoTextKey}`;
  }
  return undefined;
}

/** The first field of the form the schema found wrong, when it names one. */
export function fieldOf(error: z.ZodError): PromoField | undefined {
  for (const issue of error.issues) {
    const field = fieldOfPath(issue.path);
    if (field) return field;
  }
  return undefined;
}

/**
 * The window a new one opens as: no name yet, switched off, no coupon, no
 * dates, empty texts in both languages. A FUNCTION, so a caller that keeps or
 * edits what it got can never change what the next reader gets. With a name
 * filled in it passes `promoModalSchema` (a test pins it): a draft saved as it
 * stands, named, has to read back the same. Without one it does not: a window
 * is saved with a name.
 */
export function defaultPromoModal(): PromoModal {
  const empty = (): PromoText => ({
    eyebrow: "",
    title: "",
    body: "",
    button: "",
    url: "",
  });
  return {
    name: "",
    enabled: false,
    couponCode: null,
    delaySeconds: 5,
    startsAt: null,
    endsAt: null,
    content: { es: empty(), en: empty() },
  };
}

/**
 * What a stored value is, or null when it is not a window (a hand-edited row,
 * a shape an older build wrote). Read with `promoStoredSchema`: a window that
 * is on and that a save would refuse (a capture one with no coupon) still
 * reads. Never throws.
 */
export function parsePromoModal(value: unknown): PromoModal | null {
  const parsed = promoStoredSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * Whether a language can be SHOWN: it has a title and a button, each with at
 * least one VISIBLE character (a text of zero-width spaces, a soft hyphen or a
 * braille blank is not a text). The eyebrow and the body are optional.
 * Whitespace is not a text.
 */
export function isPromoTextComplete(
  text: Pick<PromoText, "title" | "button">,
): boolean {
  return hasVisibleCharacter(text.title) && hasVisibleCharacter(text.button);
}

/** The languages that cannot be shown yet. */
export function incompletePromoLocales(
  content: Record<PromoLocale, Pick<PromoText, "title" | "button">>,
): PromoLocale[] {
  return PROMO_LOCALES.filter(
    (locale) => !isPromoTextComplete(content[locale]),
  );
}
