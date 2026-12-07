import { z } from "zod";
import {
  asInboxAdmin,
  INBOX_CALL_DEADLINE_MS,
  type InboxCall,
  type InboxFailure,
} from "@/lib/whatsapp/inbox/admin-call";
import { mediaBucket, SIGNED_URL_SECONDS } from "@/lib/whatsapp/inbox/bucket";
import {
  afterCursorFilter,
  decodeCursor,
  encodeCursor,
  isInstant,
} from "@/lib/whatsapp/inbox/cursor";
import { deliveryOf } from "@/lib/whatsapp/inbox/delivery";
import { isInlineType } from "@/lib/whatsapp/inbox/media-types";
import { cleanLine } from "@/lib/whatsapp/inbox/plain-text";
import { parseSearch, type Search } from "@/lib/whatsapp/inbox/search";
import {
  isTemplateLocale,
  TEMPLATE_LOCALES,
  templateLocaleOf,
  type TemplateChoice,
  type TemplateLocale,
} from "@/lib/whatsapp/inbox/template-rules";
import {
  readChoosableTemplates,
  readNumberContext,
} from "@/lib/whatsapp/inbox/template-source";
import {
  MEDIA_STATES,
  type ConversationRow,
  type ConversationSummary,
  type MediaState,
  type MessageRow,
  type MessageView,
} from "@/lib/whatsapp/inbox/types";
import { replyWindow } from "@/lib/whatsapp/inbox/window";
import { loggable } from "@/lib/whatsapp/safe-log";

/**
 * What the dashboard reads of the WhatsApp inbox: the list of conversations,
 * one thread, the two numbers of the menu, the address of a file, and the
 * templates the team may answer with once a window has closed.
 *
 * SERVER ONLY, and for administrators only, through the door of
 * `admin-call.ts` (role check first, one clock, a deadline). Nothing here
 * writes: every query is a plain `from(...).select(...)`, and
 * `inbox-writes.test.ts` fails if one is not.
 *
 * What a client wrote is DATA. It reaches the screen as the plain text it was
 * stored as (`MessageView.text`), never as markup, and nothing here builds
 * markup out of it. What the screen is given has no storage path, no provider
 * id and no author id: only what it draws.
 *
 * The routes of `app/api/dashboard/whatsapp/` call these with the bearer token
 * of the request, and answer `{ error }` with the status each key stands for.
 */

export type InboxReadError = InboxFailure | "invalid" | "not_found";

/** What a test may stand in for: the clock of the call. The routes pass nothing. */
export type ReadOptions = { clock?: () => Date };

/**
 * No «closed» since 2026-12-07 (the owner's decision): nothing closes a
 * conversation any more, opening it is what attends it.
 */
export const INBOX_FILTERS = ["unanswered", "all"] as const;
export type InboxFilter = (typeof INBOX_FILTERS)[number];

/** Conversations per page of the list. */
export const CONVERSATION_PAGE_SIZE = 30;
/** Messages of a thread read at once: the latest ones; a thread longer than this has earlier ones. */
export const THREAD_PAGE_SIZE = 200;
/** The most conversations one search matches in each of its three ways. */
const SEARCH_MATCHES = 30;
/** The database never answers more than a thousand rows; the menu's numbers stop there. */
const COUNT_LIMIT = 1_000;

/** What the list and the thread read of a conversation: the columns a summary is made of. */
const CONVERSATION_COLUMNS =
  "id, phone, contact_id, profile_name, status, last_inbound_at, last_message_at, last_message_preview, last_message_direction, unread_count, unanswered_since";
export type ListedConversation = Pick<
  ConversationRow,
  | "id"
  | "phone"
  | "contact_id"
  | "profile_name"
  | "status"
  | "last_inbound_at"
  | "last_message_at"
  | "last_message_preview"
  | "last_message_direction"
  | "unread_count"
  | "unanswered_since"
>;
const MESSAGE_COLUMNS =
  "id, conversation_id, direction, author, kind, body, media, status, error, sent_at, created_at";

const listInputSchema = z.strictObject({
  filter: z.enum(INBOX_FILTERS).default("unanswered"),
  q: z.string().max(200).optional(),
  cursor: z.string().max(200).optional(),
});

const threadInputSchema = z.strictObject({
  conversationId: z.uuid(),
  after: z.uuid().optional(),
});

/** The contact of a conversation, as far as the list reads it. */
type ContactName = {
  id: string;
  first_name: string | null;
  last_name: string | null;
};

const rowsOf = <T>(data: unknown): T[] =>
  Array.isArray(data) ? (data as T[]) : [];

/**
 * The reads are the routes' (`app/api/dashboard/whatsapp/`): a route has the
 * bearer token of its request or nothing, and nothing is `forbidden` here,
 * BEFORE the door. Left to the door, a missing token would go on to
 * `authenticate`, which then falls back to the request's own access COOKIE: a
 * fallback made for Server Actions (a page left open past its token's expiry)
 * that must never authenticate a plain GET a page of another site can cause.
 * The answer is the one every other way of not being an administrator gets.
 */
const noToken = (accessToken: string | null): boolean =>
  typeof accessToken !== "string" || accessToken.trim() === "";

/** The contact's own name, one line; null when she has none on record. */
function contactName(contact: ContactName | undefined): string | null {
  if (!contact) return null;
  return cleanLine(
    [contact.first_name, contact.last_name]
      .filter((part): part is string => typeof part === "string")
      .join(" "),
    120,
  );
}

/**
 * One conversation as the list shows it. The name is the contact's, else her
 * WhatsApp profile's, else the number; `window` is judged at `now`, the one
 * instant of the call.
 */
export function summaryOf(
  row: ListedConversation,
  contact: ContactName | undefined,
  now: Date,
): ConversationSummary {
  const own = contactName(contact);
  const displayName = own ?? cleanLine(row.profile_name, 120) ?? row.phone;
  return {
    id: row.id,
    displayName,
    phone: row.phone,
    contact: contact ? { id: contact.id, name: displayName } : null,
    preview: row.last_message_preview ?? "",
    lastMessageAt: row.last_message_at,
    lastMessageDirection: row.last_message_direction,
    unreadCount: row.unread_count,
    unansweredSince: row.unanswered_since,
    status: row.status,
    window: replyWindow(row.last_inbound_at, now),
  };
}

/** What the thread shows of one stored message. */
export function viewOf(
  row: Pick<
    MessageRow,
    | "id"
    | "direction"
    | "author"
    | "kind"
    | "body"
    | "media"
    | "status"
    | "error"
    | "sent_at"
    | "created_at"
  >,
  now: Date,
): MessageView {
  const delivery = deliveryOf(row, now);
  const media = row.media;
  return {
    id: row.id,
    direction: row.direction,
    author: row.author,
    kind: row.kind,
    text: row.body,
    media:
      media && typeof media === "object" && isMediaState(media.state)
        ? {
            state: media.state,
            mime: typeof media.mime === "string" ? media.mime : null,
            filename:
              typeof media.filename === "string" ? media.filename : null,
            size: typeof media.size === "number" ? media.size : null,
          }
        : null,
    status: delivery.status,
    error: delivery.error,
    at: row.sent_at ?? row.created_at,
  };
}

function isMediaState(value: unknown): value is MediaState {
  return (MEDIA_STATES as readonly unknown[]).includes(value);
}

/** The contacts named by `rows`, by id. One read, a page's worth of ids. */
async function contactsOf(
  call: InboxCall,
  rows: readonly ListedConversation[],
): Promise<Map<string, ContactName>> {
  const ids = [
    ...new Set(
      rows
        .map((row) => row.contact_id)
        .filter((id): id is string => typeof id === "string"),
    ),
  ];
  const found = new Map<string, ContactName>();
  if (ids.length === 0) return found;
  const data = await call.rows(
    "read the contacts of the page",
    call.db.from("contacts").select("id, first_name, last_name").in("id", ids),
  );
  for (const contact of rowsOf<ContactName>(data))
    found.set(contact.id, contact);
  return found;
}

/**
 * The ids of the conversations that match a search, from three places a
 * client is found by: her number, her WhatsApp profile name, and the name of
 * her contact. Each is its own query and the ids are joined in code: user
 * text is never put inside a filter string (a comma or a parenthesis there is
 * syntax). At most `SEARCH_MATCHES` per place, newest first.
 */
async function searchIds(call: InboxCall, search: Search): Promise<string[]> {
  const ids = new Set<string>();

  if (search.phrase !== "") {
    const byProfile = await call.rows(
      "search by profile name",
      call.db
        .from("whatsapp_conversations")
        .select("id")
        .regexIMatch("profile_name", search.phrase)
        .order("last_message_at", { ascending: false, nullsFirst: false })
        .limit(SEARCH_MATCHES),
    );
    for (const row of rowsOf<{ id: string }>(byProfile)) ids.add(row.id);
  }

  if (search.digits.length >= 3) {
    const byPhone = await call.rows(
      "search by number",
      call.db
        .from("whatsapp_conversations")
        .select("id")
        .ilike("phone", `%${search.digits}%`)
        .order("last_message_at", { ascending: false, nullsFirst: false })
        .limit(SEARCH_MATCHES),
    );
    for (const row of rowsOf<{ id: string }>(byPhone)) ids.add(row.id);
  }

  // A contact matches when EVERY word is in her first or her last name.
  const perTerm: Set<string>[] = [];
  for (const pattern of search.patterns) {
    const [first, last] = await Promise.all([
      call.rows(
        "search by first name",
        call.db
          .from("contacts")
          .select("id")
          .regexIMatch("first_name", pattern)
          .limit(100),
      ),
      call.rows(
        "search by last name",
        call.db
          .from("contacts")
          .select("id")
          .regexIMatch("last_name", pattern)
          .limit(100),
      ),
    ]);
    perTerm.push(
      new Set(
        [...rowsOf<{ id: string }>(first), ...rowsOf<{ id: string }>(last)].map(
          (row) => row.id,
        ),
      ),
    );
  }
  const contactIds = (perTerm[0] ? [...perTerm[0]] : []).filter((id) =>
    perTerm.every((matching) => matching.has(id)),
  );
  if (contactIds.length > 0) {
    const byContact = await call.rows(
      "search by contact",
      call.db
        .from("whatsapp_conversations")
        .select("id")
        .in("contact_id", contactIds.slice(0, 100))
        .order("last_message_at", { ascending: false, nullsFirst: false })
        .limit(SEARCH_MATCHES),
    );
    for (const row of rowsOf<{ id: string }>(byContact)) ids.add(row.id);
  }
  return [...ids];
}

export type ConversationListReply =
  | {
      ok: true;
      conversations: ConversationSummary[];
      /** Hand it back as `cursor` for the next page; null on the last. */
      nextCursor: string | null;
    }
  | { ok: false; error: InboxReadError };

/**
 * One page of the list, newest message first.
 *
 * `filter`: `unanswered` (open, with a message of hers nobody has opened or
 * answered since) or `all` (every open conversation). Nothing closes a
 * conversation any more; one closed before 2026-12-07 is out of both, and a
 * new message of hers or an answer reopens it. `q` searches by name or
 * number (at most 90 matches in all, so a search is for finding a person, not
 * for paging the whole inbox). `cursor` is the one a page gave back.
 */
export async function listConversations(
  accessToken: string | null,
  input: unknown,
  options: ReadOptions = {},
): Promise<ConversationListReply> {
  if (noToken(accessToken)) return { ok: false, error: "forbidden" };
  const run = await asInboxAdmin(
    accessToken,
    INBOX_CALL_DEADLINE_MS,
    "list conversations",
    async (call): Promise<ConversationListReply> => {
      const parsed = listInputSchema.safeParse(input ?? {});
      if (!parsed.success) return { ok: false, error: "invalid" };
      const { filter, q, cursor: cursorText } = parsed.data;
      const cursor = cursorText === undefined ? null : decodeCursor(cursorText);
      if (cursorText !== undefined && cursor === null) {
        return { ok: false, error: "invalid" };
      }

      let ids: string[] | null = null;
      const search = parseSearch(q);
      if (search) {
        ids = await searchIds(call, search);
        if (ids.length === 0) {
          return { ok: true, conversations: [], nextCursor: null };
        }
      }

      let query = call.db
        .from("whatsapp_conversations")
        .select(CONVERSATION_COLUMNS);
      query = query.eq("status", "open");
      if (filter === "unanswered") {
        query = query.not("unanswered_since", "is", null);
      }
      if (ids) query = query.in("id", ids);
      if (cursor) query = query.or(afterCursorFilter(cursor));

      const data = await call.rows(
        "read the conversations",
        query
          .order("last_message_at", { ascending: false, nullsFirst: false })
          .order("id", { ascending: false })
          // One more than a page, to know whether there is a next one.
          .limit(CONVERSATION_PAGE_SIZE + 1),
      );
      const found = rowsOf<ListedConversation>(data);
      const page = found.slice(0, CONVERSATION_PAGE_SIZE);
      const contacts = await contactsOf(call, page);
      const last = page[page.length - 1];
      return {
        ok: true,
        conversations: page.map((row) =>
          summaryOf(
            row,
            row.contact_id ? contacts.get(row.contact_id) : undefined,
            call.now,
          ),
        ),
        nextCursor:
          found.length > CONVERSATION_PAGE_SIZE && last
            ? encodeCursor({ t: last.last_message_at, id: last.id })
            : null,
      };
    },
    options.clock,
  );
  return run.done ? run.value : { ok: false, error: run.error };
}

export type ThreadReply =
  | {
      ok: true;
      conversation: ConversationSummary;
      /** Oldest first. */
      messages: MessageView[];
      /** There are messages before the first one returned. */
      hasEarlier: boolean;
    }
  | { ok: false; error: InboxReadError };

/**
 * One conversation and its messages, oldest first: the latest
 * `THREAD_PAGE_SIZE`, or, with `after` (the id of the last message the screen
 * has), only what came since. A message's delivery state can change after it
 * was shown, so the screen that wants fresh states reads the whole thread
 * again, as the poll does.
 */
export async function readThread(
  accessToken: string | null,
  input: unknown,
  options: ReadOptions = {},
): Promise<ThreadReply> {
  if (noToken(accessToken)) return { ok: false, error: "forbidden" };
  const run = await asInboxAdmin(
    accessToken,
    INBOX_CALL_DEADLINE_MS,
    "read a thread",
    async (call): Promise<ThreadReply> => {
      const parsed = threadInputSchema.safeParse(input);
      if (!parsed.success) return { ok: false, error: "invalid" };
      const { conversationId, after } = parsed.data;

      const conversation = (await call.rows(
        "read the conversation",
        call.db
          .from("whatsapp_conversations")
          .select(CONVERSATION_COLUMNS)
          .eq("id", conversationId)
          .maybeSingle(),
      )) as ListedConversation | null;
      if (!conversation) return { ok: false, error: "not_found" };

      // Where `after` stands, if it is a message of THIS conversation.
      let since: { at: string; id: string } | null = null;
      if (after) {
        const anchor = (await call.rows(
          "read the message after which to read",
          call.db
            .from("whatsapp_messages")
            .select("id, created_at")
            .eq("id", after)
            .eq("conversation_id", conversationId)
            .maybeSingle(),
        )) as { id: string; created_at: string } | null;
        if (anchor && isInstant(anchor.created_at)) {
          since = { at: anchor.created_at, id: anchor.id };
        }
      }

      let query = call.db
        .from("whatsapp_messages")
        .select(MESSAGE_COLUMNS)
        .eq("conversation_id", conversationId);
      if (since) {
        query = query.or(
          `created_at.gt.${since.at},and(created_at.eq.${since.at},id.gt.${since.id})`,
        );
      }
      // Newest first and cut, then turned round: the latest messages, in the
      // order they are read. Without `after`; with it, the oldest of the new.
      const ascending = since !== null;
      const data = await call.rows(
        "read the messages",
        query
          .order("created_at", { ascending })
          .order("id", { ascending })
          .limit(THREAD_PAGE_SIZE + 1),
      );
      const found = rowsOf<MessageRow>(data);
      const cut = found.slice(0, THREAD_PAGE_SIZE);
      const ordered = ascending ? cut : cut.reverse();
      const contactRows = conversation.contact_id
        ? await contactsOf(call, [conversation])
        : new Map<string, ContactName>();
      return {
        ok: true,
        conversation: summaryOf(
          conversation,
          conversation.contact_id
            ? contactRows.get(conversation.contact_id)
            : undefined,
          call.now,
        ),
        messages: ordered.map((row) => viewOf(row, call.now)),
        hasEarlier: !ascending && found.length > THREAD_PAGE_SIZE,
      };
    },
    options.clock,
  );
  return run.done ? run.value : { ok: false, error: run.error };
}

export type InboxCounts = {
  /** Her messages nobody has opened, over the open conversations. */
  unread: number;
  /** Open conversations with a message of hers nobody has answered. */
  unanswered: number;
};

export type CountsReply =
  { ok: true; counts: InboxCounts } | { ok: false; error: InboxReadError };

/**
 * The two numbers of the menu. `unread` is the SUM of her unopened messages
 * (the sound plays when it goes UP, so a second message in a conversation
 * already unread must raise it), `unanswered` the number of conversations
 * waiting for an answer. Both stop counting at a thousand rows, which is far
 * past a centre's inbox.
 */
export async function readInboxCounts(
  accessToken: string | null,
  options: ReadOptions = {},
): Promise<CountsReply> {
  if (noToken(accessToken)) return { ok: false, error: "forbidden" };
  const run = await asInboxAdmin(
    accessToken,
    INBOX_CALL_DEADLINE_MS,
    "count the inbox",
    async (call): Promise<CountsReply> => {
      const [unread, unanswered] = await Promise.all([
        call.rows(
          "count the unread",
          call.db
            .from("whatsapp_conversations")
            .select("unread_count")
            .eq("status", "open")
            .gt("unread_count", 0)
            .limit(COUNT_LIMIT),
        ),
        call.rows(
          "count the unanswered",
          call.db
            .from("whatsapp_conversations")
            .select("id")
            .eq("status", "open")
            .not("unanswered_since", "is", null)
            .limit(COUNT_LIMIT),
        ),
      ]);
      return {
        ok: true,
        counts: {
          unread: rowsOf<{ unread_count: number }>(unread).reduce(
            (sum, row) => sum + (Number(row.unread_count) || 0),
            0,
          ),
          unanswered: rowsOf<unknown>(unanswered).length,
        },
      };
    },
    options.clock,
  );
  return run.done ? run.value : { ok: false, error: run.error };
}

export type MediaUrlReply =
  | {
      ok: true;
      /** A signed address that works for `expiresIn` seconds. */
      url: string;
      expiresIn: number;
      mime: string | null;
      filename: string | null;
      /** Draw it in the page; false means offer it as a download (the address already forces one). */
      inline: boolean;
    }
  | { ok: false; error: InboxReadError }
  /** The file is not in the bucket (yet): `state` is where the copy stands. */
  | { ok: false; error: "not_stored"; state: MediaState };

/**
 * The address of the file of one message: signed, valid for 60 seconds, given
 * only to an administrator, and only for a file that is really in the bucket,
 * under its own conversation's folder. A type that a browser could run is
 * given with a download header, never to be drawn.
 */
export async function signMediaUrl(
  accessToken: string | null,
  messageId: unknown,
  options: ReadOptions = {},
): Promise<MediaUrlReply> {
  if (noToken(accessToken)) return { ok: false, error: "forbidden" };
  const run = await asInboxAdmin(
    accessToken,
    INBOX_CALL_DEADLINE_MS,
    "sign a file",
    async (call): Promise<MediaUrlReply> => {
      const parsed = z.uuid().safeParse(messageId);
      if (!parsed.success) return { ok: false, error: "invalid" };

      const row = (await call.rows(
        "read the message of the file",
        call.db
          .from("whatsapp_messages")
          .select("id, conversation_id, media")
          .eq("id", parsed.data)
          .maybeSingle(),
      )) as {
        id: string;
        conversation_id: string;
        media: MessageRow["media"];
      } | null;
      if (!row) return { ok: false, error: "not_found" };

      const media = row.media;
      if (!media || typeof media !== "object" || !isMediaState(media.state)) {
        return { ok: false, error: "not_found" };
      }
      const path = media.path;
      if (
        media.state !== "stored" ||
        typeof path !== "string" ||
        // Its own conversation's folder, and no way out of it.
        !path.startsWith(`${row.conversation_id}/`) ||
        path.split("/").includes("..")
      ) {
        return { ok: false, error: "not_stored", state: media.state };
      }

      const inline = isInlineType(media.mime);
      const { data, error } = await call.run(
        "sign the file",
        mediaBucket(call.storage).createSignedUrl(
          path,
          SIGNED_URL_SECONDS,
          inline ? undefined : { download: media.filename ?? true },
        ),
      );
      if (error || !data?.signedUrl) {
        console.error(
          "[inbox] sign a file: the storage refused",
          loggable(error),
        );
        return { ok: false, error: "failed" };
      }
      return {
        ok: true,
        url: data.signedUrl,
        expiresIn: SIGNED_URL_SECONDS,
        mime: typeof media.mime === "string" ? media.mime : null,
        filename: typeof media.filename === "string" ? media.filename : null,
        inline,
      };
    },
    options.clock,
  );
  return run.done ? run.value : { ok: false, error: run.error };
}

export type TemplateListReply =
  | {
      ok: true;
      /** The language of the list: the one asked for, else the conversation's own. */
      locale: TemplateLocale;
      /** The templates that may be offered in it, by name. */
      templates: TemplateChoice[];
      /** The number said STOP (or cannot be looked up): no template may be written to it. */
      blocked: boolean;
    }
  | { ok: false; error: InboxReadError };

const templatesInputSchema = z.strictObject({
  conversationId: z.uuid(),
  locale: z.enum(TEMPLATE_LOCALES).optional(),
});

/**
 * The templates the team may answer a conversation with once its window has
 * closed: approved by Meta, utility, a version in the language (her contact's
 * preferred language, Spanish when there is none, unless the screen asks for
 * the other), nothing the dashboard cannot fill. The send judges all of it
 * AGAIN on the server by the same rules (`template-rules.ts`): this is what is
 * offered, never what is trusted.
 *
 * `blocked` says the number is not to be written to at all (a STOP, on its
 * contact or on the list kept by number), so the screen says so instead of
 * letting somebody fill in a form that can only be refused. A STOP list that
 * cannot be read fails the whole read: nothing is offered on a list nobody
 * read.
 */
export async function listInboxTemplates(
  accessToken: string | null,
  input: unknown,
  options: ReadOptions = {},
): Promise<TemplateListReply> {
  if (noToken(accessToken)) return { ok: false, error: "forbidden" };
  const run = await asInboxAdmin(
    accessToken,
    INBOX_CALL_DEADLINE_MS,
    "list the templates",
    async (call): Promise<TemplateListReply> => {
      const parsed = templatesInputSchema.safeParse(input);
      if (!parsed.success) return { ok: false, error: "invalid" };

      const conversation = (await call.rows(
        "read the conversation",
        call.db
          .from("whatsapp_conversations")
          .select("id, phone, contact_id")
          .eq("id", parsed.data.conversationId)
          .maybeSingle(),
      )) as { id: string; phone: string; contact_id: string | null } | null;
      if (!conversation) return { ok: false, error: "not_found" };

      const number = await readNumberContext(call, conversation);
      const locale: TemplateLocale = isTemplateLocale(parsed.data.locale)
        ? parsed.data.locale
        : templateLocaleOf(number.preferredLanguage);
      if (number.blocked) {
        return { ok: true, locale, templates: [], blocked: true };
      }
      return {
        ok: true,
        locale,
        templates: await readChoosableTemplates(call, locale),
        blocked: false,
      };
    },
    options.clock,
  );
  return run.done ? run.value : { ok: false, error: run.error };
}
