import {
  templateChoiceIssue,
  type TemplateChoiceIssue,
} from "@/lib/campaigns/whatsapp-eligibility";
import { scrub } from "@/lib/whatsapp/inbox/plain-text";
import { MESSAGE_BODY_MAX } from "@/lib/whatsapp/inbox/types";
import { hasDynamicUrlButton, renderPreview } from "@/lib/whatsapp/templates";
import type { WhatsAppTemplateRow } from "@/lib/whatsapp/types";

/**
 * The rules of answering a client with a TEMPLATE, for the conversations whose
 * 24-hour window has closed: which templates may be offered, in which language,
 * and what the person who fills them in may type.
 *
 * PURE: the screen loads this file in the browser (the picker, the fields, the
 * preview), and the server loads the same one to judge the same things again
 * before anything is sent. It imports no client and nothing of the session.
 *
 * WHICH TEMPLATE MAY BE OFFERED. The campaigns' own rule (`templateChoiceIssue`:
 * approved by Meta, one this dashboard can fill, written in the language asked
 * for) plus two of the inbox's:
 *
 *  - UTILITY only. The consent a client gave to be written to is for her
 *    booking (the notices) or for news and offers (marketing), and a reply in
 *    the inbox is neither: she wrote first. A MARKETING template sent to
 *    somebody who never agreed to marketing would be exactly what the
 *    consent-by-purpose rule exists to prevent, so the picker never offers one.
 *  - No template with a button whose address ends in a `{{n}}`: nothing here
 *    fills a button, and Meta would refuse every message of it.
 *
 * WHAT THE PERSON TYPES. One line for each `{{n}}`, never empty (Meta refuses
 * an empty parameter), at most `PARAM_MAX` characters, and exactly as many as
 * the template declares. A longer text is REFUSED, never cut: what is sent must
 * be what was read on the screen.
 */

export const TEMPLATE_LOCALES = ["es", "en"] as const;
export type TemplateLocale = (typeof TEMPLATE_LOCALES)[number];

/** The most characters one `{{n}}` may hold (code points). */
export const PARAM_MAX = 300;
/** Meta's own ceiling on the number of parameters; ours is lower, see `templates.ts`. */
export const PARAMS_MAX_COUNT = 50;

/**
 * The language a conversation is written in, as far as the centre knows it:
 * her contact's preferred language, Spanish when there is none. The column
 * defaults to English for a contact nobody asked, so the picker lets the
 * person switch: this is only where it starts.
 */
export function templateLocaleOf(preferred: unknown): TemplateLocale {
  return preferred === "en" ? "en" : "es";
}

export function isTemplateLocale(value: unknown): value is TemplateLocale {
  return (TEMPLATE_LOCALES as readonly unknown[]).includes(value);
}

/** What the rules read of a template: the columns the server selects. */
export type InboxTemplateRow = Pick<
  WhatsAppTemplateRow,
  | "id"
  | "name"
  | "language"
  | "category"
  | "status"
  | "body"
  | "param_count"
  | "unsupported_reason"
  | "buttons"
>;

export type TemplateRefusal =
  TemplateChoiceIssue | "template_category" | "template_button";

/**
 * Null when the template may be offered and sent in `locale`; otherwise why
 * not. The first reason that applies is the answer.
 */
export function templateRefusal(
  row: InboxTemplateRow | null | undefined,
  locale: TemplateLocale,
): TemplateRefusal | null {
  // `templateChoiceIssue` reads only the status, the unsupported reason and
  // the language, which `InboxTemplateRow` has.
  const issue = templateChoiceIssue(row as WhatsAppTemplateRow | null, locale);
  if (issue) return issue;
  if (!row) return "template_missing";
  if (row.category !== "UTILITY") return "template_category";
  if (hasDynamicUrlButton({ buttons: row.buttons ?? [] })) {
    return "template_button";
  }
  return null;
}

/** A template as the picker shows it: what is needed to choose it and fill it in. */
export type TemplateChoice = {
  id: string;
  name: string;
  /** Meta's own code of the version (`es`, `es_ES`, `en_US`...). */
  language: string;
  /** The text with its `{{n}}` still in it. */
  body: string;
  /** How many `{{n}}` it has: how many fields to draw. */
  paramCount: number;
};

export function choiceOf(row: InboxTemplateRow): TemplateChoice {
  return {
    id: row.id,
    name: row.name,
    language: row.language,
    body: row.body,
    paramCount: Math.max(0, Math.trunc(row.param_count) || 0),
  };
}

export type ParamsProblem =
  | { reason: "count" }
  | { reason: "empty"; index: number }
  | { reason: "too_long"; index: number };

/**
 * What was typed, as it is sent: each value one line (whitespace collapsed,
 * control characters removed), exactly `count` of them, none empty, none over
 * `PARAM_MAX`. A problem names the first field at fault.
 */
export function cleanParams(
  raw: readonly unknown[],
  count: number,
): { ok: true; values: string[] } | ({ ok: false } & ParamsProblem) {
  if (raw.length !== count) return { ok: false, reason: "count" };
  const values: string[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const { text, truncated } = scrub(raw[index], {
      max: PARAM_MAX,
      multiline: false,
    });
    if (truncated) return { ok: false, reason: "too_long", index };
    if (text === "") return { ok: false, reason: "empty", index };
    values.push(text);
  }
  return { ok: true, values };
}

/**
 * The message as the client reads it: the template's text with the values in,
 * line breaks kept (a template body has them), at most the limit of a stored
 * message. A value that looks like a placeholder is not expanded again.
 */
export function filledBody(body: string, values: readonly string[]): string {
  const { text } = scrub(renderPreview(body, [...values]), {
    max: MESSAGE_BODY_MAX,
    multiline: true,
  });
  return text.replace(/^\n+|\n+$/g, "");
}
