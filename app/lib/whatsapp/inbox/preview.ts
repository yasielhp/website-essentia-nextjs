import { cleanLine } from "@/lib/whatsapp/inbox/plain-text";
import { PREVIEW_MAX, type MessageKind } from "@/lib/whatsapp/inbox/types";

/**
 * The line the list of conversations shows under a name: the last message in
 * a few words.
 *
 * PURE: the webhook computes it when a message arrives and stores it with the
 * conversation, and the thread computes it for what the team sends.
 *
 * It is plain text, nothing else: one line (no line breaks, no runs of spaces,
 * no control or direction-changing characters), at most 200 characters (code
 * points, the way the database counts them; a longer text ends in «…»). It is
 * never markup: the screen draws it as text, and nothing here builds any.
 *
 * What a message that has no text of its own is called is the one thing in it
 * that is a language. The stored line is written in Spanish, the centre's
 * language (`locale` picks English for a screen that builds its own).
 */

export type PreviewLocale = "es" | "en";

const KIND_LABELS: Record<PreviewLocale, Record<MessageKind, string>> = {
  es: {
    text: "Mensaje",
    image: "Foto",
    audio: "Audio",
    video: "Vídeo",
    document: "Documento",
    sticker: "Sticker",
    location: "Ubicación",
    contacts: "Contacto",
    reaction: "Reacción",
    button: "Botón",
    interactive: "Respuesta",
    template: "Plantilla",
    unsupported: "Mensaje no compatible",
  },
  en: {
    text: "Message",
    image: "Photo",
    audio: "Audio",
    video: "Video",
    document: "Document",
    sticker: "Sticker",
    location: "Location",
    contacts: "Contact",
    reaction: "Reaction",
    button: "Button",
    interactive: "Reply",
    template: "Template",
    unsupported: "Unsupported message",
  },
};

/**
 * The kinds whose line says WHAT it is before what it carries («Foto: la
 * entrada»): a caption alone would not tell a photo from a sentence. The rest
 * (text, a button's text, a template's text) are their words.
 */
const LABELLED: ReadonlySet<MessageKind> = new Set([
  "image",
  "audio",
  "video",
  "document",
  "sticker",
  "location",
  "contacts",
  "reaction",
]);

/** The name of a kind of message («Foto», «Photo»). */
export function kindLabel(
  kind: MessageKind,
  locale: PreviewLocale = "es",
): string {
  return KIND_LABELS[locale][kind] ?? KIND_LABELS[locale].unsupported;
}

/**
 * The preview of a message: its text on one line, led by its kind's name when
 * that is not text, and only the kind's name when it has no text. Never empty,
 * never throws, never longer than 200 characters.
 */
export function messagePreview(
  kind: MessageKind,
  body: string | null | undefined,
  locale: PreviewLocale = "es",
): string {
  const label = kindLabel(kind, locale);
  // One more than the limit, so a text that is cut can be told from one that
  // just fits.
  const text = cleanLine(body, PREVIEW_MAX + 1);
  const line = text ? (LABELLED.has(kind) ? `${label}: ${text}` : text) : label;
  return fit(line);
}

/** `line` cut to the preview's limit, with «…» when something was left out. */
function fit(line: string): string {
  const points = Array.from(line);
  if (points.length <= PREVIEW_MAX) return line;
  return `${points
    .slice(0, PREVIEW_MAX - 1)
    .join("")
    .trimEnd()}…`;
}
