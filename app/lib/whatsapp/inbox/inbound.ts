import { cleanBody, cleanLine } from "@/lib/whatsapp/inbox/plain-text";
import { MESSAGE_BODY_MAX, type MessageKind } from "@/lib/whatsapp/inbox/types";
import { toCampaignPhone } from "@/lib/whatsapp/phone";

/**
 * What Meta's webhook says about one inbound message, read into the one shape
 * the inbox stores.
 *
 * PURE, and it throws nothing: the webhook answers 200 whatever the body
 * holds, because Meta does not send a message again once it was acknowledged,
 * so a body this file cannot read must cost that ONE message and nothing else.
 * The body is signed, not trusted to have the shape Meta's reference promises:
 * every field is read as `unknown`, every string is scrubbed (NUL, lone
 * surrogates, control and direction-changing characters: see `plain-text.ts`)
 * and every cap counts code points.
 *
 * Every type Meta can send is read, and the ones the inbox cannot show (an
 * order, a system notice, a type that does not exist yet) become the kind
 * `unsupported` with a fixed body: the raw payload is never copied anywhere.
 *
 * Invariant: the five kinds that carry a file (`image`, `audio`, `video`,
 * `document`, `sticker`) come out with `media`, and nothing else does. A file
 * message whose id is missing or malformed cannot be fetched, so it is
 * `unsupported` (its caption, if it had one, is kept as the body).
 */

/** Every kind an inbound message can have: `template` is only ever sent. */
export type InboundKind = Exclude<MessageKind, "template">;

/** The body stored for a message the inbox cannot show. A fixed text, never Meta's. */
export const UNSUPPORTED_BODY = "Mensaje no compatible";

/** What is known of a file before it is copied: all of it is Meta's word. */
export type InboundMedia = {
  /** Meta's id of the file: letters, digits, `_` and `-`, at most 128. */
  metaMediaId: string;
  /** Lower case, without parameters (`audio/ogg`). */
  mime: string | null;
  sha256: string | null;
  /** A document's own name, scrubbed, with no folder in it. */
  filename: string | null;
};

export type InboundMessage = {
  /** Meta's id (`wamid`): the idempotency key. Printable ASCII, at most 512. */
  providerId: string;
  /** E.164, `+` and 8 to 15 digits. */
  phone: string;
  /** Her WhatsApp profile name, one line, at most 100 characters. */
  profileName: string | null;
  kind: InboundKind;
  /** The type Meta sent, reduced to letters, digits and `_` (for logs only). */
  rawType: string;
  /** Plain text, at most 4096 characters. */
  body: string | null;
  media: InboundMedia | null;
  /** The `wamid` this message answers, quotes or reacts to. */
  replyToProviderId: string | null;
  /** When Meta says she sent it, ISO; null when it did not say. */
  sentAt: string | null;
};

type Json = Record<string, unknown>;

const PROFILE_NAME_MAX = 100;
const FILENAME_MAX = 255;
const NAMES_MAX = 20;
const CONTACTS_SCANNED_MAX = 100;
const MESSAGES_PER_BATCH_MAX = 1000;
/** 2100-01-01 in seconds: a timestamp past it is a mistake, not a time. */
const TIMESTAMP_MAX_SECONDS = 4_102_444_800;

/** A JSON object (not an array, not null), or null. */
function asRecord(value: unknown): Json | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Json)
    : null;
}

/** A string of printable ASCII only, 1 to `max` characters; else null. */
function printableId(value: unknown, max: number): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > max) {
    return null;
  }
  return /^[!-~]+$/.test(value) ? value : null;
}

/** Meta's media id: it goes into a URL path, so nothing but a plain token. */
function mediaIdOf(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value)
    ? value
    : null;
}

/** `audio/ogg; codecs=opus` as `audio/ogg`; null when it is not a media type. */
function mimeOf(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 255) return null;
  const base = (value.split(";")[0] ?? "").trim().toLowerCase();
  return /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/.test(
    base,
  )
    ? base
    : null;
}

/** Meta's hash of the file: base64 or hex, or nothing. */
function hashOf(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z0-9+/_=-]{16,128}$/.test(value)
    ? value
    : null;
}

/** The last part of a path, scrubbed: `a/b\c.pdf` is `c.pdf`. */
function filenameOf(value: unknown): string | null {
  const line = cleanLine(value, FILENAME_MAX);
  if (!line) return null;
  const name = (line.split(/[\\/]/).pop() ?? "").trim();
  return name === "" || name === "." || name === ".." ? null : name;
}

function digitsOf(value: string): string {
  return value.replace(/\D/g, "");
}

/** Her number, from `from` (digits, international, no `+`), or null. */
function phoneOf(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const digits = digitsOf(value);
  return digits ? toCampaignPhone(`+${digits}`) : null;
}

/**
 * The number of the sender of one raw entry of `value.messages`, written as
 * the conversation's (E.164), or null. Read on its own, so a message that
 * cannot be stored still says whose it is. Never throws.
 */
export function senderPhoneOf(raw: unknown): string | null {
  try {
    return phoneOf(asRecord(raw)?.from);
  } catch {
    return null;
  }
}

/** Meta's seconds since the epoch, as an ISO instant; null when absurd. */
function sentAtOf(value: unknown): string | null {
  const seconds =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value)
        : NaN;
  if (
    !Number.isFinite(seconds) ||
    seconds <= 0 ||
    seconds > TIMESTAMP_MAX_SECONDS
  ) {
    return null;
  }
  return new Date(seconds * 1000).toISOString();
}

/**
 * The profile name Meta sent for `fromDigits`: the entry of `contacts` whose
 * `wa_id` is that number. When no entry names a `wa_id` at all and there is
 * exactly one, it is hers.
 */
function profileNameFor(contacts: unknown, fromDigits: string): string | null {
  if (!Array.isArray(contacts)) return null;
  const entries = contacts
    .slice(0, CONTACTS_SCANNED_MAX)
    .map(asRecord)
    .filter((entry): entry is Json => entry !== null);

  const exact = entries.find(
    (entry) =>
      typeof entry.wa_id === "string" && digitsOf(entry.wa_id) === fromDigits,
  );
  const only =
    entries.length === 1 && entries[0] && entries[0].wa_id === undefined
      ? entries[0]
      : undefined;
  const chosen = exact ?? only;
  return cleanLine(asRecord(chosen?.profile)?.name, PROFILE_NAME_MAX);
}

function mediaOf(
  value: Json | null,
  withFilename: boolean,
): InboundMedia | null {
  const metaMediaId = mediaIdOf(value?.id);
  if (!value || !metaMediaId) return null;
  return {
    metaMediaId,
    mime: mimeOf(value.mime_type),
    sha256: hashOf(value.sha256),
    filename: withFilename ? filenameOf(value.filename) : null,
  };
}

function coordinate(value: unknown, limit: number): string | null {
  const number =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value)
        : NaN;
  if (!Number.isFinite(number) || Math.abs(number) > limit) return null;
  return String(Math.round(number * 1e6) / 1e6);
}

/** «Name · Address (lat, lng)»: what the team reads of a shared location. */
function locationBody(value: Json | null): string | null {
  if (!value) return null;
  const place = [cleanLine(value.name, 200), cleanLine(value.address, 400)]
    .filter((part): part is string => part !== null)
    .join(" · ");
  const lat = coordinate(value.latitude, 90);
  const lng = coordinate(value.longitude, 180);
  const where = lat !== null && lng !== null ? `${lat}, ${lng}` : null;
  if (place && where) return `${place} (${where})`;
  return place || where;
}

/** The names on a shared contact card, never the numbers or addresses on it. */
function contactNames(value: unknown): string | null {
  if (!Array.isArray(value)) return null;
  const names: string[] = [];
  for (const card of value.slice(0, NAMES_MAX)) {
    const name = asRecord(asRecord(card)?.name);
    const full =
      cleanLine(name?.formatted_name, 100) ??
      cleanLine(
        [cleanLine(name?.first_name, 50), cleanLine(name?.last_name, 50)]
          .filter((part): part is string => part !== null)
          .join(" "),
        100,
      );
    if (full) names.push(full);
  }
  return names.length > 0
    ? cleanLine(names.join(", "), MESSAGE_BODY_MAX)
    : null;
}

const FILE_TYPES: Record<
  string,
  { kind: InboundKind; caption: boolean; filename: boolean }
> = {
  image: { kind: "image", caption: true, filename: false },
  video: { kind: "video", caption: true, filename: false },
  document: { kind: "document", caption: true, filename: true },
  audio: { kind: "audio", caption: false, filename: false },
  voice: { kind: "audio", caption: false, filename: false },
  sticker: { kind: "sticker", caption: false, filename: false },
};

type Content = {
  kind: InboundKind;
  body: string | null;
  media: InboundMedia | null;
  replyToProviderId: string | null;
};

/** What the message says, by the type Meta gave it. */
function contentOf(message: Json, type: string): Content {
  const contextId = printableId(asRecord(message.context)?.id, 512);
  const content = (
    kind: InboundKind,
    body: string | null,
    media: InboundMedia | null = null,
    replyToProviderId: string | null = contextId,
  ): Content => ({ kind, body, media, replyToProviderId });
  const unsupported = (): Content => content("unsupported", UNSUPPORTED_BODY);

  const file = Object.hasOwn(FILE_TYPES, type) ? FILE_TYPES[type] : undefined;
  if (file) {
    const object =
      asRecord(message[type]) ??
      (type === "voice" ? asRecord(message.audio) : null);
    const media = mediaOf(object, file.filename);
    const caption = file.caption
      ? cleanBody(object?.caption, MESSAGE_BODY_MAX)
      : null;
    // A file that cannot be fetched is not a file message, whatever it says.
    return media
      ? content(file.kind, caption, media)
      : content("unsupported", caption ?? UNSUPPORTED_BODY);
  }

  switch (type) {
    case "text": {
      const body = cleanBody(asRecord(message.text)?.body, MESSAGE_BODY_MAX);
      return body ? content("text", body) : unsupported();
    }
    case "location": {
      const body = locationBody(asRecord(message.location));
      return body ? content("location", body) : unsupported();
    }
    case "contacts":
      return content("contacts", contactNames(message.contacts));
    case "reaction": {
      const reaction = asRecord(message.reaction);
      return content(
        "reaction",
        cleanLine(reaction?.emoji, 32),
        null,
        printableId(reaction?.message_id, 512) ?? contextId,
      );
    }
    case "button": {
      const button = asRecord(message.button);
      return content(
        "button",
        cleanBody(button?.text, MESSAGE_BODY_MAX) ??
          cleanBody(button?.payload, MESSAGE_BODY_MAX),
      );
    }
    case "interactive": {
      const interactive = asRecord(message.interactive);
      const reply =
        asRecord(interactive?.button_reply) ??
        asRecord(interactive?.list_reply);
      return content("interactive", cleanBody(reply?.title, MESSAGE_BODY_MAX));
    }
    default:
      // order, system, unsupported, and every type Meta has not invented yet.
      return unsupported();
  }
}

/**
 * One entry of `value.messages` as the inbox stores it, or null when it cannot
 * be stored: not an object, no usable `id` (nothing to make a repeated delivery
 * harmless with) or no usable sender number (nobody to file it under).
 *
 * `contacts` is the `value.contacts` array beside it, which carries the
 * sender's WhatsApp profile name. Never throws.
 */
export function readInboundMessage(
  raw: unknown,
  contacts?: unknown,
): InboundMessage | null {
  try {
    const message = asRecord(raw);
    if (!message) return null;

    const providerId = printableId(message.id, 512);
    const phone = phoneOf(message.from);
    if (!providerId || !phone) return null;

    const type = typeof message.type === "string" ? message.type : "";
    const content = contentOf(message, type);

    return {
      providerId,
      phone,
      profileName: profileNameFor(contacts, digitsOf(phone)),
      kind: content.kind,
      rawType: type.replace(/[^A-Za-z0-9_]/g, "").slice(0, 32) || "unknown",
      body: content.body,
      media: content.media,
      replyToProviderId: content.replyToProviderId,
      sentAt: sentAtOf(message.timestamp),
    };
  } catch {
    return null;
  }
}

/**
 * Every message of one `change.value` of the webhook, in order, with the ones
 * that cannot be stored left out. Never throws.
 */
export function readInboundMessages(value: unknown): InboundMessage[] {
  const record = asRecord(value);
  if (!record || !Array.isArray(record.messages)) return [];
  return record.messages
    .slice(0, MESSAGES_PER_BATCH_MAX)
    .map((message) => readInboundMessage(message, record.contacts))
    .filter((message): message is InboundMessage => message !== null);
}
