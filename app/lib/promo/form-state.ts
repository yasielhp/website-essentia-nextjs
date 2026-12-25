import {
  boundFor,
  canaryDayEnd,
  canaryDayOf,
  canaryDayStart,
  type BadDates,
} from "@/lib/coupons/form-state";
import { normalizeCouponCode } from "@/lib/coupons/rules";
import {
  codePointLength,
  fieldOfPath,
  isPlainText,
  promoModalSchema,
  PROMO_LIMITS,
  PROMO_LOCALES,
  PROMO_TEXT_KEYS,
  type PromoField,
  type PromoKind,
  type PromoLocale,
  type PromoModal,
  type PromoModalInput,
  type PromoText,
} from "./schema";
import { isPromoUrl } from "./url";

/**
 * The page of the promotional window as plain values: what is typed, what is
 * picked, and the two conversions at its edges (the setting the server answers
 * with into the form, and the form into the strict input the action takes).
 * PURE and free of the server's modules, so the screen and its tests share it
 * and a client bundle can hold it.
 *
 * Two things here exist because a plain mapping would change what the window
 * does without a word:
 *
 *  - DATES ARE CANARY DAYS, as a coupon's are: "from" is that day's first
 *    moment in the Canaries and "until" its last, and an instant that is not
 *    an edge of a day is kept as it came while the day shown is not touched
 *    (`boundFor`, the coupon form's own). A half-typed date box reads as empty:
 *    only the box knows (`validity.badInput`), and `blockedErrors` says so
 *    instead of saving "no end", which would leave the window up for ever.
 *  - A COUPON IS PICKED, NEVER TYPED. `couponCode` is whatever was saved, and
 *    the page keeps it (and offers it) even while the list of coupons is still
 *    loading or could not be read: a list that failed must never turn the
 *    setting into "no coupon" on the next save.
 */

/**
 * Every text of a language as the form holds it: all strings, the way a field
 * is. The two lines a `capture` window adds are optional in the setting (an
 * older window has none) and always present here.
 */
export type PromoFormText = Required<PromoText>;

export type PromoFormState = {
  /** The window's name, for the team (never shown to a visitor); as typed. */
  name: string;
  enabled: boolean;
  /** The coupon's code in capitals; empty is "no coupon". */
  couponCode: string;
  /** As typed: whole seconds. */
  delaySeconds: string;
  /** Canary calendar days, `YYYY-MM-DD`, or empty for open. */
  startsOn: string;
  endsOn: string;
  /**
   * Which kind of window: a button, or a form that asks for an address. Empty
   * on a new window until she chooses.
   */
  kind: PromoKind | "";
  content: Record<PromoLocale, PromoFormText>;
  /** The instants the setting came with (see the note on dates above). */
  originalStartsAt: string | null;
  originalEndsAt: string | null;
};

/**
 * What the button's address box shows as an example, by the language of the
 * TEXT being written (not the dashboard's): the wellness page of that language
 * (`/bienestar` and `/wellness` in `i18n/routing.ts`; Spanish has its prefix,
 * English, the default, has none). Not the booking page: an empty box already
 * leads there, so it would be an example of nothing to type. They are
 * addresses, not words, so they are not translated.
 */
export const PROMO_URL_EXAMPLES: Record<PromoLocale, string> = {
  es: "/es/bienestar",
  en: "/wellness",
};

/**
 * The `name` of the two date boxes. The boxes carry it (`<input name=...>`) and
 * the page finds them by it (`readBadDates`): written once, here, so a box and
 * the question put to it cannot drift apart (a renamed box would answer "not
 * half typed" for ever, and a half-typed end date would save as "no end", which
 * leaves the window up for ever). A test pins both ends.
 */
export const DATE_INPUT_NAMES = {
  startsOn: "startsOn",
  endsOn: "endsOn",
} as const satisfies Record<keyof BadDates, string>;

/**
 * Whether a key press would put a line break into a text. The body is ONE
 * paragraph and a line break is refused on save, so Enter (Shift+Enter too) is
 * not let in as it is typed; a break that is PASTED still reaches the field and
 * is refused on save, by its name. A key that confirms an input method's
 * candidate (Enter while composing) is not a line break and is never blocked.
 */
export function keyAddsLineBreak(press: {
  key: string;
  composing?: boolean;
}): boolean {
  return press.key === "Enter" && press.composing !== true;
}

/** One language of a stored setting as the form holds it: what an older window lacks is empty. */
function formText(text: PromoText): PromoFormText {
  return {
    ...text,
    topLine: text.topLine ?? "",
    fineprint: text.fineprint ?? "",
  };
}

/** The form a stored setting opens as. */
export function formFromSetting(setting: PromoModal): PromoFormState {
  return {
    name: setting.name,
    enabled: setting.enabled,
    couponCode: setting.couponCode ?? "",
    delaySeconds: String(setting.delaySeconds),
    startsOn: canaryDayOf(setting.startsAt),
    endsOn: canaryDayOf(setting.endsAt),
    kind: setting.content.kind ?? "button",
    content: {
      es: formText(setting.content.es),
      en: formText(setting.content.en),
    },
    originalStartsAt: setting.startsAt,
    originalEndsAt: setting.endsAt,
  };
}

/**
 * The keys of `dashboard.settings.welcomeWindow.validation`: what a field can be told it
 * did wrong. A tuple so a test can hold every one of them to a text in both
 * languages.
 */
export const PROMO_VALIDATION_KEYS = [
  "selectRequired",
  "codeInvalid",
  "delayInvalid",
  "dateInvalid",
  "dateIncomplete",
  "dateRange",
  "endBeforeStart",
  "tooLong",
  "plainText",
  "urlInvalid",
  "invalidField",
  "unknownCoupon",
  "nameRequired",
  "overlaps",
  "couponRequired",
] as const;
export type PromoValidationKey = (typeof PROMO_VALIDATION_KEYS)[number];

/** The message to put under each field the form (or the server) refused. */
export type PromoFormErrors = Partial<Record<PromoField, PromoValidationKey>>;

/** What a rule of the schema says, in the form's words; the schema's own text is English and never shown. */
const SCHEMA_MESSAGES: Record<string, PromoValidationKey> = {
  invalidCode: "codeInvalid",
  tooLong: "tooLong",
  plainTextOnly: "plainText",
  nameRequired: "nameRequired",
  couponRequired: "couponRequired",
  urlInvalid: "urlInvalid",
  endBeforeStart: "endBeforeStart",
  unreadableDate: "dateInvalid",
  instantRequired: "dateInvalid",
  dateOutOfRange: "dateRange",
};

/** Typed text as a whole number within bounds, or null. Digits only. */
function wholeNumber(text: string, min: number, max: number): number | null {
  const typed = text.trim();
  if (!/^\d{1,6}$/.test(typed)) return null;
  const n = Number(typed);
  return n >= min && n <= max ? n : null;
}

export type BuiltInput =
  { ok: true; input: PromoModalInput } | { ok: false; errors: PromoFormErrors };

/**
 * The strict input the action takes, or the field errors that say why not.
 * Everything the form can judge itself is judged here, field by field (a text
 * past its cap or with markup in it names its own field, a pasted line break
 * included: nothing is stripped on the way); what is left goes through the
 * very schema the server applies, so a value the server would refuse is named
 * on its field before anything is sent.
 */
export function inputFromForm(state: PromoFormState): BuiltInput {
  const errors: PromoFormErrors = {};

  // The name is the schema's own rule, asked of its field alone so that a
  // blank name is said in the same press as every other mistake: not blank
  // (a character that can be seen), plain text, at most its cap.
  const name = promoModalSchema.shape.name.safeParse(state.name);
  if (!name.success) {
    errors.name =
      SCHEMA_MESSAGES[name.error.issues[0]?.message ?? ""] ?? "invalidField";
  }

  // Not chosen is not "a button window".
  if (state.kind === "") errors["content.kind"] = "selectRequired";

  let couponCode: string | null = null;
  if (state.couponCode.trim() !== "") {
    couponCode = normalizeCouponCode(state.couponCode);
    if (couponCode === null) errors.couponCode = "codeInvalid";
  }

  const delay = wholeNumber(state.delaySeconds, 0, PROMO_LIMITS.delaySeconds);
  if (delay === null) errors.delaySeconds = "delayInvalid";

  const starts = boundFor(
    state.startsOn,
    state.originalStartsAt,
    canaryDayStart,
  );
  if ("error" in starts) errors.startsAt = "dateInvalid";
  const ends = boundFor(state.endsOn, state.originalEndsAt, canaryDayEnd);
  if ("error" in ends) errors.endsAt = "dateInvalid";

  const capture = state.kind === "capture";
  const content = { es: {}, en: {} } as Record<PromoLocale, PromoText>;
  for (const locale of PROMO_LOCALES) {
    for (const key of PROMO_TEXT_KEYS) {
      // What the other kind has no use for is not sent and not judged: a
      // button window has no top line or small print, and a capture window
      // leads nowhere, so whatever the box held is dropped, never saved.
      if (!capture && (key === "topLine" || key === "fineprint")) continue;
      if (capture && key === "url") {
        content[locale].url = "";
        continue;
      }
      const text = state.content[locale][key].trim();
      content[locale][key] = text;
      const field: PromoField = `content.${locale}.${key}`;
      if (codePointLength(text) > PROMO_LIMITS[key]) errors[field] = "tooLong";
      // The button's address has its own rule (an address on this site, or a
      // full https one) and its own words; every other text is plain text.
      else if (key === "url") {
        if (!isPromoUrl(text)) errors[field] = "urlInvalid";
      } else if (!isPlainText(text)) errors[field] = "plainText";
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const input: PromoModalInput = {
    name: state.name.trim(),
    enabled: state.enabled,
    couponCode,
    delaySeconds: delay!,
    startsAt: (starts as { value: string | null }).value,
    endsAt: (ends as { value: string | null }).value,
    // A button window carries no `kind`, as it never did: the row keeps the
    // shape the live site reads (`windows.ts`).
    content: capture ? { kind: "capture", ...content } : content,
  };

  const checked = promoModalSchema.safeParse(input);
  if (checked.success) return { ok: true, input };

  const fromSchema: PromoFormErrors = {};
  for (const issue of checked.error.issues) {
    const field = fieldOfPath(issue.path);
    if (field === undefined || field in fromSchema) continue;
    fromSchema[field] = SCHEMA_MESSAGES[issue.message] ?? "invalidField";
  }
  return { ok: false, errors: fromSchema };
}

/**
 * Which language to put on screen so that a refusal can be SEEN. Only one
 * language's fields are drawn, and an error under a field that is not on
 * screen would leave Save looking dead: nothing flagged, nothing to focus. So
 * when the language shown has no error of its own and another has, that
 * other is the one to show; otherwise nothing moves (a page with errors on
 * both keeps the one the administrator is on, and an error that is not about
 * a text, the wait or a date, which are on screen whatever the language,
 * changes nothing).
 */
export function localeToShow(
  errors: PromoFormErrors,
  current: PromoLocale,
): PromoLocale {
  const withErrors = new Set<PromoLocale>();
  for (const field of Object.keys(errors)) {
    const m = /^content\.(es|en)\./.exec(field);
    if (m) withErrors.add(m[1] as PromoLocale);
  }
  if (withErrors.size === 0 || withErrors.has(current)) return current;
  return PROMO_LOCALES.find((locale) => withErrors.has(locale)) ?? current;
}

/**
 * Whether each date box holds something the browser could not turn into a day:
 * a half-typed `<input type="date">` reports an EMPTY value, which the state
 * reads as "no date". Everything wrong with the form before anything is sent,
 * the form's own rules and the half-typed dates together, so one press shows
 * all of it. Null when there is nothing to say.
 */
export function blockedErrors(
  state: PromoFormState,
  bad: BadDates,
): PromoFormErrors | null {
  const built = inputFromForm(state);
  const all: PromoFormErrors = {
    ...(built.ok ? {} : built.errors),
    ...(bad.startsOn ? { startsAt: "dateIncomplete" as const } : {}),
    ...(bad.endsOn ? { endsAt: "dateIncomplete" as const } : {}),
  };
  return Object.keys(all).length > 0 ? all : null;
}

/** What counts when asking whether the form was touched (not the instants it remembers). */
function comparable(state: PromoFormState) {
  const { originalStartsAt, originalEndsAt, ...rest } = state;
  void originalStartsAt;
  void originalEndsAt;
  const trimmed = {} as Record<PromoLocale, PromoFormText>;
  for (const locale of PROMO_LOCALES) {
    // Every text, the button's address included: it is saved with the rest.
    trimmed[locale] = {} as PromoFormText;
    for (const key of PROMO_TEXT_KEYS) {
      trimmed[locale][key] = rest.content[locale][key].trim();
    }
  }
  return {
    ...rest,
    name: rest.name.trim(),
    couponCode: rest.couponCode.trim().toUpperCase(),
    delaySeconds: rest.delaySeconds.trim(),
    content: trimmed,
  };
}

export function isDirty(
  state: PromoFormState,
  initial: PromoFormState,
): boolean {
  return (
    JSON.stringify(comparable(state)) !== JSON.stringify(comparable(initial))
  );
}
