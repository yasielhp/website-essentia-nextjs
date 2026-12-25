import { z } from "zod";
import { scrub } from "@/lib/whatsapp/inbox/plain-text";
import type { MessageKind } from "@/lib/whatsapp/inbox/types";

/**
 * The rules of the automatic welcome of the WhatsApp inbox, as pure functions
 * (the settings card loads them too): what the text may be, which messages can
 * earn one and when a number is welcomed again. The module that sends it is
 * `welcome.ts` (server only).
 *
 * WHAT THE WELCOME IS. One fixed text, written by an administrator in
 * Settings, in each language, that the inbox sends BY ITSELF to a number the
 * first time it writes to the centre, and again after a long silence. A rule
 * of its own, independent of the AI assistant (owner's decision, 2026-12-09: the
 * assistant does not replace it).
 * It is always inside the 24 hours (she wrote first), it is never a template,
 * and it is NOT an answer: the conversation goes on waiting for the team (the
 * unread mark, the wait and the 15-minute alert email are left as they were).
 *
 * DARK BY DEFAULT: switched off, with no text, and no client-facing wording is
 * written in code. A language with no text sends nothing (a Spanish text is
 * never sent to somebody who writes in English).
 */

/**
 * How long a number must have been silent (no message of hers or ours, in
 * either direction) before it is welcomed again. A guess to be confirmed by
 * the owner: days, not hours, so a conversation that merely paused never
 * gets a second greeting.
 */
export const WELCOME_AFTER_SILENCE_DAYS = 30;

/** The most a welcome text may weigh (code points), line breaks included. */
export const WELCOME_TEXT_MAX = 1000;

/**
 * The kinds of message that can earn a welcome: what a person writes or sends.
 * NOT a reaction (it answers something), nor a button or list reply (it
 * answers a message of ours, usually a booking notice or a campaign), nor an
 * `unsupported` message (nobody knows what it was).
 */
export const WELCOME_KINDS: readonly MessageKind[] = [
  "text",
  "image",
  "audio",
  "video",
  "document",
  "sticker",
  "location",
  "contacts",
];

export function isWelcomeKind(kind: unknown): boolean {
  return (WELCOME_KINDS as readonly unknown[]).includes(kind);
}

export const WELCOME_LOCALES = ["es", "en"] as const;
export type WelcomeLocale = (typeof WELCOME_LOCALES)[number];

/**
 * One message that may earn a welcome: the first of a conversation in a
 * payload, as the store hands it on (`recordInboundPayload`) and the welcome
 * judges it (`welcome.ts`).
 */
export type WelcomeCandidate = {
  conversationId: string;
  messageId: string;
  /** E.164, the one the message came from. */
  phone: string;
  /** The contact that owns the number when exactly one does: only to pick the language and read her opt-out. */
  contactId: string | null;
  kind: string;
  body: string | null;
};

/** The text of one language as it is saved: scrubbed, trimmed, or null when it is not valid. */
export function welcomeText(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const { text, truncated } = scrub(raw, {
    max: WELCOME_TEXT_MAX,
    multiline: true,
  });
  if (truncated) return null;
  return text.replace(/^\n+|\n+$/g, "");
}

const textField = z.string().transform((raw, ctx) => {
  const text = welcomeText(raw);
  if (text === null) {
    ctx.addIssue({ code: "custom", message: "tooLong" });
    return z.NEVER;
  }
  return text;
});

/**
 * What the Settings card saves and the webhook reads: STRICT, so nothing the
 * browser invents rides along. An empty text can be READ (that language sends
 * nothing) but not saved (`missingWelcomeTexts`); there are no variables, no name and no placeholder: the
 * conversation's contact link is a display link and is never trusted to say
 * who a person is.
 */
export const welcomeSettingSchema = z.strictObject({
  enabled: z.boolean(),
  es: textField,
  en: textField,
});

export type WelcomeSetting = z.output<typeof welcomeSettingSchema>;

/** The languages with no text: both are required to save, switched on or off. */
export function missingWelcomeTexts(setting: WelcomeSetting): WelcomeLocale[] {
  return WELCOME_LOCALES.filter((locale) => setting[locale].trim() === "");
}

/** Switched off, with no text: what is read when nothing was saved or it cannot be read. */
export const WELCOME_OFF: WelcomeSetting = { enabled: false, es: "", en: "" };

/** The text to send in a language, or null: switched off, or that language has none. */
export function welcomeBody(
  setting: WelcomeSetting,
  locale: WelcomeLocale,
): string | null {
  if (!setting.enabled) return null;
  const text = setting[locale];
  return text.trim() === "" ? null : text;
}

/** The language of the welcome: English only for somebody known to prefer it, else Spanish. */
export function welcomeLocaleOf(preferred: unknown): WelcomeLocale {
  return preferred === "en" ? "en" : "es";
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The instant before which a message counts as "a long time ago". */
export function silenceCutoff(now: Date): Date {
  return new Date(now.getTime() - WELCOME_AFTER_SILENCE_DAYS * DAY_MS);
}

/**
 * Whether the number has been silent long enough: `priorAt` is the newest
 * message of the conversation BEFORE the one being welcomed, in either
 * direction (null: there is none, so this is the first message). A prior that
 * cannot be read as a date counts as recent: when in doubt, no welcome.
 */
export function isFirstOrAfterSilence(
  priorAt: string | null,
  now: Date,
): boolean {
  if (priorAt === null) return true;
  const at = Date.parse(priorAt);
  if (Number.isNaN(at)) return false;
  return at < silenceCutoff(now).getTime();
}

/**
 * Whether a welcome may be claimed now: none ever was, or the last was long
 * ago. Unreadable means no. This is the second lock, after the prior message:
 * the one that two webhooks racing cannot both pass (see `welcome.ts`).
 */
export function mayClaimWelcome(welcomedAt: string | null, now: Date): boolean {
  if (welcomedAt === null) return true;
  const at = Date.parse(welcomedAt);
  if (Number.isNaN(at)) return false;
  return at < silenceCutoff(now).getTime();
}

/**
 * What the Settings card is told: the setting, or why not. `forbidden` is
 * everybody who is not an administrator, said the same way whichever they are;
 * `unreadable` is a STORED row the schema refuses (the card says so instead of
 * showing a default that a save would write over somebody's text, and offers
 * to replace it on purpose); `invalid` is a body the schema refuses; `failed`
 * is a write or a read that did not finish (a read: the card offers to try
 * again; a save, "it may or may not have been saved": the card reads again).
 */
export type WelcomeReply =
  | { ok: true; setting: WelcomeSetting }
  | { ok: false; error: "forbidden" | "invalid" | "unreadable" | "failed" };
