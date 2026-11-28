import { z } from "zod";
import { endBoundSchema, startBoundSchema } from "@/lib/coupons/input";
import { normalizeCouponCode } from "@/lib/coupons/rules";

/**
 * The promotional window (the modal a visitor sees on entering the website):
 * what the setting holds, as a strict schema, and what makes a language of it
 * complete.
 *
 * PURE and browser-safe, and apart from `save.ts` and `read.ts` on purpose:
 * the page checks the same schema in the browser, and those two import the
 * admin client, which a client bundle must never reach. A test
 * (`promo-writes.test.ts`) follows this file's imports and fails if one ever
 * leads to a server-only module.
 *
 * WHAT IS STORED is one JSON value in `app_settings` under `promo_modal`
 * (`constants.ts`). The coupon is named by its CODE and not by its id: the
 * public route and the checkout both look a coupon up by code, and the page
 * shows it. A coupon's code can still change until its first use, so the code
 * saved here can come to name nothing; the reader of the setting treats an
 * unknown code as "no window" (`save.ts` refuses to save one, and the page
 * warns when it finds one that stopped existing).
 *
 * PLAIN TEXT, ALWAYS. The site draws these texts as text nodes, never as
 * markup, and the schema refuses (not strips) what could be read as markup:
 * `<` and `>` and every control character, line breaks included. A body is
 * therefore ONE paragraph. A refusal tells the administrator which field and
 * why; a silent strip would publish something other than what was typed.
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

/** The most each text may hold (UTF-16 units, as an `<input maxLength>` counts) and the longest wait. */
export const PROMO_LIMITS = {
  eyebrow: 60,
  title: 80,
  body: 400,
  button: 40,
  delaySeconds: 60,
} as const;

/**
 * What cannot be in a text: the characters that open and close markup, every
 * control character (tab and line breaks included) and the two Unicode line
 * separators. Emoji joiners and the like stay: they are legitimate text.
 */
const NOT_PLAIN = /[<>\p{Cc}\p{Zl}\p{Zp}]/u;

/** Whether a text is plain: nothing markup could be made of. */
export const isPlainText = (text: string): boolean => !NOT_PLAIN.test(text);

const plainText = (max: number) =>
  z.string().trim().max(max, "tooLong").refine(isPlainText, "plainTextOnly");

/** One language of the window. Any of them may be empty while it is being written. */
export const promoTextSchema = z.strictObject({
  /** The small line above the title; optional. */
  eyebrow: plainText(PROMO_LIMITS.eyebrow),
  title: plainText(PROMO_LIMITS.title),
  body: plainText(PROMO_LIMITS.body),
  button: plainText(PROMO_LIMITS.button),
});

export type PromoText = z.output<typeof promoTextSchema>;
export type PromoTextKey = keyof PromoText;
export const PROMO_TEXT_KEYS = [
  "eyebrow",
  "title",
  "body",
  "button",
] as const satisfies readonly PromoTextKey[];

export const promoModalSchema = z
  .strictObject({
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

/** What the page sends. */
export type PromoModalInput = z.input<typeof promoModalSchema>;
/** What the schema hands the save, and what the setting is once read. */
export type PromoModal = z.output<typeof promoModalSchema>;

/** A field of the form, for the screen to mark when a save names one. */
export type PromoField =
  | "enabled"
  | "couponCode"
  | "delaySeconds"
  | "startsAt"
  | "endsAt"
  | `content.${PromoLocale}.${PromoTextKey}`;

const TOP_FIELDS: ReadonlySet<string> = new Set([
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
 * The window as a never-saved setting reads: switched off, no coupon, no
 * dates, empty texts in both languages. A FUNCTION, so a caller that keeps or
 * edits what it got can never change what the next reader gets. It must pass
 * `promoModalSchema` (a test pins it): a draft saved as it stands has to read
 * back the same.
 */
export function defaultPromoModal(): PromoModal {
  const empty = (): PromoText => ({
    eyebrow: "",
    title: "",
    body: "",
    button: "",
  });
  return {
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
 * a shape an older build wrote). Never throws.
 */
export function parsePromoModal(value: unknown): PromoModal | null {
  const parsed = promoModalSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * Whether a language can be SHOWN: it has a title and a button. The eyebrow
 * and the body are optional. Whitespace is not a text.
 */
export function isPromoTextComplete(
  text: Pick<PromoText, "title" | "button">,
): boolean {
  return text.title.trim() !== "" && text.button.trim() !== "";
}

/** The languages that cannot be shown yet. */
export function incompletePromoLocales(
  content: Record<PromoLocale, Pick<PromoText, "title" | "button">>,
): PromoLocale[] {
  return PROMO_LOCALES.filter(
    (locale) => !isPromoTextComplete(content[locale]),
  );
}
