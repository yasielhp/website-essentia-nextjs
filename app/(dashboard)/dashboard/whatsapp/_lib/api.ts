import {
  isTemplateLocale,
  type TemplateChoice,
  type TemplateLocale,
} from "@/lib/whatsapp/inbox/template-rules";
import type {
  ContextLine,
  ConversationSummary,
  MediaState,
  MessageView,
} from "@/lib/whatsapp/inbox/types";

/**
 * The screen's side of the four read routes (`app/api/dashboard/whatsapp/`):
 * one function per route, each giving back a RESULT and never throwing, with
 * what came back checked for shape before the screen draws any of it.
 *
 * The fetch is handed in (`createInboxApi`), so what this does with answers
 * can be tested with a fake; `client.ts` gives it the one that carries the
 * session's token.
 *
 * The routes answer `{ error }` with a key and a status; here a 403 is
 * `forbidden` whatever the body says (this account is not an administrator's:
 * asking again will not change it) and a 401 is `unauthenticated` (no usable
 * token on that request: the screen asks again, slowly), and an answer that is
 * not even JSON (a gateway's page, a dropped connection) is `failed`. What the
 * server answered is never shown as it came: the screen has its own words for
 * each key.
 */

export type ApiError =
  | "forbidden"
  | "unauthenticated"
  | "invalid"
  | "not_found"
  | "not_stored"
  | "timeout"
  | "failed"
  | "network";

export type ApiResult<T> =
  { ok: true; value: T } | { ok: false; error: ApiError; state?: MediaState };

export type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export type InboxCounts = { unread: number; unanswered: number };
export type ConversationPage = {
  conversations: ConversationSummary[];
  nextCursor: string | null;
};
export type ThreadRead = {
  conversation: ConversationSummary;
  messages: MessageView[];
  hasEarlier: boolean;
};
export type TemplateListRead = {
  locale: TemplateLocale;
  templates: TemplateChoice[];
  /** The number said STOP: no template may be written to it. */
  blocked: boolean;
};
/** The conversation of a contact, or none: for the link on her page. */
export type ConversationOfContact = { conversationId: string | null };
/** Where the copy of a file stands after it was asked for again (`skipped`: it was final already). */
export type MediaRetry = { state: MediaState | "skipped" };
export type MediaAddress = {
  url: string;
  expiresIn: number;
  mime: string | null;
  filename: string | null;
  inline: boolean;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === "string";
const isNullableString = (value: unknown): value is string | null =>
  value === null || typeof value === "string";
const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

const MEDIA_STATES: readonly unknown[] = [
  "pending",
  "stored",
  "failed",
  "too_large",
];

export function isConversationSummary(
  value: unknown,
): value is ConversationSummary {
  if (!isRecord(value)) return false;
  const window = value.window;
  return (
    isString(value.id) &&
    isString(value.displayName) &&
    isString(value.phone) &&
    isString(value.preview) &&
    isNullableString(value.lastMessageAt) &&
    isNullableString(value.unansweredSince) &&
    isCount(value.unreadCount) &&
    (value.status === "open" || value.status === "closed") &&
    (value.contact === null ||
      (isRecord(value.contact) &&
        isString(value.contact.id) &&
        isString(value.contact.name))) &&
    isRecord(window) &&
    typeof window.open === "boolean" &&
    isCount(window.remainingMs)
  );
}

export function isMessageView(value: unknown): value is MessageView {
  if (!isRecord(value)) return false;
  const media = value.media;
  return (
    isString(value.id) &&
    (value.direction === "in" || value.direction === "out") &&
    isString(value.author) &&
    isString(value.kind) &&
    isNullableString(value.text) &&
    isString(value.status) &&
    isNullableString(value.error) &&
    isString(value.at) &&
    (media === null ||
      (isRecord(media) &&
        MEDIA_STATES.includes(media.state) &&
        isNullableString(media.mime) &&
        isNullableString(media.filename)))
  );
}

function parseCounts(body: unknown): InboxCounts | null {
  return isRecord(body) && isCount(body.unread) && isCount(body.unanswered)
    ? { unread: body.unread, unanswered: body.unanswered }
    : null;
}

function parsePage(body: unknown): ConversationPage | null {
  if (!isRecord(body) || !Array.isArray(body.conversations)) return null;
  if (!body.conversations.every(isConversationSummary)) return null;
  if (!isNullableString(body.nextCursor)) return null;
  return {
    conversations: body.conversations as ConversationSummary[],
    nextCursor: body.nextCursor as string | null,
  };
}

function parseThread(body: unknown): ThreadRead | null {
  if (!isRecord(body) || !isConversationSummary(body.conversation)) return null;
  if (!Array.isArray(body.messages) || !body.messages.every(isMessageView)) {
    return null;
  }
  return {
    conversation: body.conversation,
    messages: body.messages as MessageView[],
    hasEarlier: body.hasEarlier === true,
  };
}

function isTemplateChoice(value: unknown): value is TemplateChoice {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.name) &&
    isString(value.language) &&
    isString(value.body) &&
    isCount(value.paramCount) &&
    Number.isInteger(value.paramCount)
  );
}

function parseTemplates(body: unknown): TemplateListRead | null {
  if (!isRecord(body) || !isTemplateLocale(body.locale)) return null;
  if (!Array.isArray(body.templates)) return null;
  if (!body.templates.every(isTemplateChoice)) return null;
  if (typeof body.blocked !== "boolean") return null;
  return {
    locale: body.locale,
    templates: body.templates as TemplateChoice[],
    blocked: body.blocked,
  };
}

function isContextLine(value: unknown): value is ContextLine {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.at) &&
    (value.source === "booking" || value.source === "campaign") &&
    (value.channel === "whatsapp" || value.channel === "email") &&
    isString(value.title) &&
    (value.status === "sent" ||
      value.status === "delivered" ||
      value.status === "read")
  );
}

function parseContext(body: unknown): ContextLine[] | null {
  if (!isRecord(body) || !Array.isArray(body.lines)) return null;
  return body.lines.every(isContextLine) ? (body.lines as ContextLine[]) : null;
}

function parseConversationOfContact(
  body: unknown,
): ConversationOfContact | null {
  if (!isRecord(body)) return null;
  if (body.conversationId === null) return { conversationId: null };
  return isString(body.conversationId) && body.conversationId !== ""
    ? { conversationId: body.conversationId }
    : null;
}

function parseMedia(body: unknown): MediaAddress | null {
  if (!isRecord(body) || !isString(body.url) || body.url === "") return null;
  // Only an address over HTTPS is ever handed to the page.
  if (!/^https:\/\//i.test(body.url)) return null;
  return {
    url: body.url,
    expiresIn: isCount(body.expiresIn) ? body.expiresIn : 60,
    mime: isNullableString(body.mime) ? (body.mime ?? null) : null,
    filename: isNullableString(body.filename) ? (body.filename ?? null) : null,
    inline: body.inline === true,
  };
}

function parseRetry(body: unknown): MediaRetry | null {
  if (!isRecord(body)) return null;
  const state = body.state;
  return state === "skipped" || MEDIA_STATES.includes(state)
    ? { state: state as MediaRetry["state"] }
    : null;
}

const KNOWN: readonly string[] = [
  "forbidden",
  "invalid",
  "not_found",
  "not_stored",
  "timeout",
  "failed",
];

export type FilterName = "unanswered" | "all" | "closed";

export function createInboxApi(fetcher: FetchLike) {
  async function call<T>(
    path: string,
    parse: (body: unknown) => T | null,
    init: RequestInit = { cache: "no-store" },
  ): Promise<ApiResult<T>> {
    let response: Response;
    try {
      response = await fetcher(path, init);
    } catch {
      return { ok: false, error: "network" };
    }
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    // A 403 is final: this account may not read the inbox. A 401 is NOT: it
    // is what a request gets when the token could not be sent (the hourly
    // renewal had a blip) or the Auth server could not be asked, and the next
    // request may well carry a good one, so the screen keeps asking (slowly:
    // the poller backs off) instead of going quiet until a reload.
    if (response.status === 403) return { ok: false, error: "forbidden" };
    if (response.status === 401) return { ok: false, error: "unauthenticated" };
    if (!response.ok) {
      const key = isRecord(body) && isString(body.error) ? body.error : "";
      const error = (KNOWN.includes(key) ? key : "failed") as ApiError;
      const state =
        isRecord(body) && MEDIA_STATES.includes(body.state)
          ? (body.state as MediaState)
          : undefined;
      return { ok: false, error, ...(state ? { state } : {}) };
    }
    const value = parse(body);
    return value === null
      ? { ok: false, error: "failed" }
      : { ok: true, value };
  }

  const get = <T>(path: string, parse: (body: unknown) => T | null) =>
    call(path, parse);

  return {
    summary: () => get("/api/dashboard/whatsapp/summary", parseCounts),

    conversations: (query: {
      filter: FilterName;
      q?: string;
      cursor?: string | null;
    }) => {
      const params = new URLSearchParams({ filter: query.filter });
      if (query.q && query.q.trim() !== "") params.set("q", query.q.trim());
      if (query.cursor) params.set("cursor", query.cursor);
      return get(`/api/dashboard/whatsapp/conversations?${params}`, parsePage);
    },

    thread: (conversationId: string) =>
      get(
        `/api/dashboard/whatsapp/conversations/${encodeURIComponent(conversationId)}/messages`,
        parseThread,
      ),

    /** What the system already sent to the person of a conversation, oldest first. */
    context: (conversationId: string) =>
      get(
        `/api/dashboard/whatsapp/conversations/${encodeURIComponent(conversationId)}/context`,
        parseContext,
      ),

    /** The conversation of a contact (null when she has none). Refused to anybody but an administrator. */
    byContact: (contactId: string) =>
      get(
        `/api/dashboard/whatsapp/by-contact/${encodeURIComponent(contactId)}`,
        parseConversationOfContact,
      ),

    /** The templates the team may answer with; `locale` asks for the other language. */
    templates: (conversationId: string, locale?: TemplateLocale | null) =>
      get(
        `/api/dashboard/whatsapp/conversations/${encodeURIComponent(conversationId)}/templates${locale ? `?locale=${locale}` : ""}`,
        parseTemplates,
      ),

    mediaUrl: (messageId: string) =>
      get(
        `/api/dashboard/whatsapp/media/${encodeURIComponent(messageId)}`,
        parseMedia,
      ),

    /**
     * Copies the file of a message again, now, because somebody asked (a copy
     * that is `pending` or `failed`). A POST, and a route: a copy can take most
     * of a minute, and an action would hold up the reply sent from this page.
     */
    retryMedia: (messageId: string) =>
      call(
        `/api/dashboard/whatsapp/media/${encodeURIComponent(messageId)}/retry`,
        parseRetry,
        { method: "POST", cache: "no-store" },
      ),
  };
}

export type InboxApi = ReturnType<typeof createInboxApi>;
