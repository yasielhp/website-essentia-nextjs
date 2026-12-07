/**
 * An in-memory stand-in for the tables of the WhatsApp inbox, for tests only:
 * nothing in the app imports this file. It sits on `chainDb` and answers the
 * query chains the inbox modules build from a few arrays, the way PostgREST
 * would.
 *
 * It knows exactly what the inbox uses and REFUSES anything else (it throws
 * `unsupported ...`), so a query built from a step this does not understand
 * fails the test instead of being quietly answered with every row:
 *   select (the columns asked for are all that come back), eq, neq, in, is,
 *   not(col, "is", null), gt, gte, lt, lte, ilike, regexIMatch (a regular expression,
 *   case blind), or (conditions `col.op.value`
 *   and `and(...)`, ops eq lt lte gt gte is), order (several, `nullsFirst`),
 *   limit, range, maybeSingle, single, insert, update, delete, and `.select()`
 *   after any of them. A delete of a conversation takes its messages with it,
 *   as the foreign key (`ON DELETE CASCADE`) does; only the retention job
 *   deletes.
 * A JSON path on a column (`media->>state`) is read as PostgREST reads it.
 *
 * A column the code names must EXIST, as in Postgres (`TABLE_COLUMNS`, which
 * `inbox-migration.test.ts` does not read: it is the migration's list, copied
 * here, and a test below compares it with the migration file).
 *
 * `record_whatsapp_inbound` is the SQL function's own logic, written again
 * here (find or make the conversation of the number, insert the message once
 * by its provider id, and move the conversation only when a row went in). The
 * real function is tested on PGlite (`inbox-migration.test.ts`); this copy is
 * what lets the callers be tested without a database, and it is only as good
 * as its resemblance to the file.
 */

import { chainDb, type Step } from "@/lib/campaigns/fake-db";

export type Row = Record<string, unknown>;

export type InboxTables = {
  whatsapp_conversations: Row[];
  whatsapp_messages: Row[];
  contacts?: Row[];
  /** The other tables the inbox reads (templates, the STOP list, the notices of the thread's context). */
  [other: string]: Row[] | undefined;
};

export const TABLE_COLUMNS: Record<string, readonly string[]> = {
  whatsapp_conversations: [
    "id",
    "phone",
    "contact_id",
    "profile_name",
    "status",
    "handler",
    "last_inbound_at",
    "last_message_at",
    "last_message_preview",
    "last_message_direction",
    "unread_count",
    "unanswered_since",
    "alerted_at",
    // 20261207_whatsapp_welcome.sql, a migration of its own on top of the inbox's.
    "welcomed_at",
    "created_at",
    "updated_at",
  ],
  whatsapp_messages: [
    "id",
    "conversation_id",
    "direction",
    "author",
    "author_user_id",
    "kind",
    "body",
    "media",
    "provider_id",
    "reply_to_provider_id",
    "status",
    "error",
    "sent_at",
    "created_at",
  ],
  contacts: [
    "id",
    "first_name",
    "last_name",
    "email",
    "phone",
    "preferred_language",
    "whatsapp_opted_in_at",
    "whatsapp_marketing_opted_in_at",
    "whatsapp_opted_out_at",
    "newsletter_subscribed",
    "newsletter_unsubscribed_at",
  ],
  // The tables below are not the inbox's: their columns are copied from the
  // migrations that make them (20261117a and 20261117e, 20261117l), and only
  // the ones the inbox reads are listed beyond what the database has.
  whatsapp_templates: [
    "id",
    "meta_id",
    "name",
    "language",
    "category",
    "status",
    "header_format",
    "header_text",
    "body",
    "footer_text",
    "buttons",
    "param_count",
    "example_params",
    "rejection_reason",
    "unsupported_reason",
    "synced_at",
    "created_by",
    "created_at",
    "updated_at",
  ],
  whatsapp_suppressed_phones: ["phone", "reason", "created_at"],
  // The automatic welcome's text and switch live in one row of `app_settings`.
  app_settings: ["key", "value", "updated_at", "updated_by"],
  // For the thread's context: 20260814b (booking_events), 20260905 and the
  // later migrations of the campaigns (campaign_recipients, campaigns).
  bookings: ["id", "contact_id", "created_at"],
  booking_events: [
    "id",
    "booking_id",
    "channel",
    "event",
    "actor_id",
    "actor_role",
    "recipient_id",
    "recipient",
    "status",
    "error",
    "provider_id",
    "summary",
    "payload",
    "created_at",
    "delivered_at",
    "read_at",
  ],
  campaign_recipients: [
    "id",
    "campaign_id",
    "contact_id",
    "email",
    "language",
    "status",
    "provider_id",
    "error",
    "sent_at",
    "delivered_at",
    "opened_at",
    "clicked_at",
    "created_at",
    "phone",
    "read_at",
    "claimed_at",
    "cycle",
    "variant",
    "vars",
  ],
  campaigns: ["id", "name", "status", "channel", "kind", "sent_at"],
};

/** The id the n-th row written gets: a uuid, as the database's would be. */
export const uuid = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export type Failure = {
  table: string;
  kind: "select" | "insert" | "update" | "delete";
  chain: Step[];
};

type Options = {
  /** Whether this query fails with a database error (the test decides). */
  fail?: (query: Failure) => boolean;
  /** The clock `created_at` and `updated_at` are written with. */
  now?: () => Date;
  /** Runs just before an UPDATE lands (a test makes something else happen first). */
  beforeUpdate?: (table: string) => void;
  /** Whether `record_whatsapp_inbound` fails with a database error. */
  failRpc?: boolean;
};

const unsupported = (what: string): never => {
  throw new Error(`unsupported ${what}`);
};

const kindOf = (chain: Step[]): "select" | "insert" | "update" | "delete" =>
  chain.some((s) => s.name === "insert")
    ? "insert"
    : chain.some((s) => s.name === "update")
      ? "update"
      : chain.some((s) => s.name === "delete")
        ? "delete"
        : "select";

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** Orders two values the way the database would: instants as instants, the rest as text. */
function compare(a: unknown, b: unknown): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  const x = String(a);
  const y = String(b);
  if (ISO.test(x) && ISO.test(y)) return Date.parse(x) - Date.parse(y);
  return x < y ? -1 : x > y ? 1 : 0;
}

/** The value of a column, or of a JSON path (`media->>state`) inside it. */
function valueOf(row: Row, column: string): unknown {
  const [name, path] = column.split("->>");
  const value = row[name!];
  if (path === undefined) return value;
  if (value === null || typeof value !== "object") return null;
  const inner = (value as Row)[path];
  return inner === undefined || inner === null ? null : String(inner);
}

function checkColumn(table: string, column: string): void {
  const known = TABLE_COLUMNS[table];
  if (!known) return;
  const name = column.split("->>")[0]!;
  if (!known.includes(name)) {
    throw new Error(`column ${table}.${name} does not exist`);
  }
}

function likeToRegExp(pattern: string): RegExp {
  let source = "";
  for (const c of pattern) {
    if (c === "%") source += "[\\s\\S]*";
    else if (c === "_") source += "[\\s\\S]";
    else source += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${source}$`, "i");
}

type Test = (row: Row) => boolean;

function conditionOf(table: string, text: string): Test {
  const first = text.indexOf(".");
  const second = text.indexOf(".", first + 1);
  const column = text.slice(0, first);
  const op = text.slice(first + 1, second);
  const value = text.slice(second + 1);
  checkColumn(table, column);
  switch (op) {
    case "eq":
      return (row) => String(valueOf(row, column)) === value;
    case "lt":
      return (row) => {
        const v = valueOf(row, column);
        return v !== null && compare(v, value) < 0;
      };
    case "lte":
      return (row) => {
        const v = valueOf(row, column);
        return v !== null && compare(v, value) <= 0;
      };
    case "gt":
      return (row) => {
        const v = valueOf(row, column);
        return v !== null && compare(v, value) > 0;
      };
    case "gte":
      return (row) => {
        const v = valueOf(row, column);
        return v !== null && compare(v, value) >= 0;
      };
    case "is":
      return (row) => (valueOf(row, column) ?? null) === null;
    default:
      return unsupported(`or() operator ${op}`);
  }
}

/** The top-level pieces of `a.eq.1,and(b.lt.2,c.gt.3)`, split at commas outside parentheses. */
function splitTop(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const c of text) {
    if (c === "(") depth += 1;
    if (c === ")") depth -= 1;
    if (c === "," && depth === 0) {
      parts.push(current);
      current = "";
    } else current += c;
  }
  parts.push(current);
  return parts;
}

function orTest(table: string, text: string): Test {
  const tests = splitTop(text).map((piece): Test => {
    if (piece.startsWith("and(") && piece.endsWith(")")) {
      const all = splitTop(piece.slice(4, -1)).map((p) =>
        conditionOf(table, p),
      );
      return (row) => all.every((t) => t(row));
    }
    return conditionOf(table, piece);
  });
  return (row) => tests.some((t) => t(row));
}

function filtersOf(table: string, chain: Step[]): Test[] {
  return chain.flatMap((step): Test[] => {
    const args = step.args;
    switch (step.name) {
      case "eq": {
        const [column, value] = args as [string, unknown];
        checkColumn(table, column);
        // `eq` on null is a bug in PostgREST's wire format (`eq.null` is the
        // text "null"): the code must say `is`.
        if (value === null) return unsupported("eq(column, null): use is()");
        return [(row) => String(valueOf(row, column)) === String(value)];
      }
      case "neq": {
        const [column, value] = args as [string, unknown];
        checkColumn(table, column);
        return [(row) => String(valueOf(row, column)) !== String(value)];
      }
      case "in": {
        const [column, values] = args as [string, unknown[]];
        checkColumn(table, column);
        const set = new Set(values.map(String));
        return [(row) => set.has(String(valueOf(row, column)))];
      }
      case "is": {
        const [column, value] = args as [string, unknown];
        checkColumn(table, column);
        if (value !== null) return unsupported("is(column, non-null)");
        return [(row) => (valueOf(row, column) ?? null) === null];
      }
      case "not": {
        const [column, op, value] = args as [string, string, unknown];
        checkColumn(table, column);
        if (op !== "is" || value !== null) return unsupported("not(...)");
        return [(row) => (valueOf(row, column) ?? null) !== null];
      }
      case "gt":
      case "gte":
      case "lt":
      case "lte": {
        const [column, value] = args as [string, unknown];
        checkColumn(table, column);
        const test = conditionOf(table, `${column}.${step.name}.${value}`);
        return [test];
      }
      case "ilike": {
        const [column, pattern] = args as [string, string];
        checkColumn(table, column);
        const regexp = likeToRegExp(pattern);
        return [(row) => regexp.test(String(row[column] ?? ""))];
      }
      case "regexIMatch": {
        const [column, pattern] = args as [string, string];
        checkColumn(table, column);
        const regexp = new RegExp(pattern, "i");
        return [(row) => regexp.test(String(row[column] ?? ""))];
      }
      case "or":
        return [orTest(table, String(args[0]))];
      default:
        return [];
    }
  });
}

const KNOWN_STEPS = new Set([
  "select",
  "insert",
  "update",
  "delete",
  "eq",
  "neq",
  "in",
  "is",
  "not",
  "gt",
  "gte",
  "lt",
  "lte",
  "ilike",
  "regexIMatch",
  "or",
  "order",
  "limit",
  "range",
  "maybeSingle",
  "single",
]);

function sorted(table: string, rows: Row[], chain: Step[]): Row[] {
  const orders = chain.filter((s) => s.name === "order");
  if (orders.length === 0) return rows;
  for (const step of orders) checkColumn(table, String(step.args[0]));
  return [...rows].sort((a, b) => {
    for (const step of orders) {
      const column = String(step.args[0]);
      const options = (step.args[1] ?? {}) as {
        ascending?: boolean;
        nullsFirst?: boolean;
      };
      const ascending = options.ascending !== false;
      // Postgres: nulls are the LARGEST values, so first when descending.
      const nullsFirst = options.nullsFirst ?? !ascending;
      const x = valueOf(a, column) ?? null;
      const y = valueOf(b, column) ?? null;
      if (x === null && y === null) continue;
      if (x === null) return nullsFirst ? -1 : 1;
      if (y === null) return nullsFirst ? 1 : -1;
      const c = compare(x, y);
      if (c !== 0) return ascending ? c : -c;
    }
    return 0;
  });
}

/** The columns a `select` asks for, checked, or null for all of them. */
function columnsOf(table: string, chain: Step[]): string[] | null {
  const step = chain.find((s) => s.name === "select");
  const text = step?.args[0];
  if (typeof text !== "string" || text.trim() === "*") return null;
  const columns = text.split(",").map((c) => c.trim());
  for (const column of columns) {
    if (column.includes("(")) return unsupported(`embed ${column}`);
    checkColumn(table, column);
  }
  return columns;
}

const project = (row: Row, columns: string[] | null): Row => {
  if (!columns) return { ...row };
  return Object.fromEntries(columns.map((c) => [c, row[c]]));
};

export function fakeInboxDb(tables: InboxTables, options: Options = {}) {
  const now = options.now ?? (() => new Date());
  let serial = 0;
  const nextId = () => {
    serial += 1;
    return uuid(900 + serial);
  };
  const rpcs: { name: string; args: Row }[] = [];

  const table = (name: string): Row[] => {
    const rows = (tables as Record<string, Row[] | undefined>)[name];
    if (!rows) throw new Error(`relation ${name} does not exist`);
    return rows;
  };

  const built = chainDb((name, chain) => {
    for (const step of chain) {
      if (!KNOWN_STEPS.has(step.name)) unsupported(`step ${step.name}`);
    }
    const kind = kindOf(chain);
    if (options.fail?.({ table: name, kind, chain })) {
      return { data: null, error: { message: "boom", code: "XX000" } };
    }
    const rows = table(name);
    const wantsOne = chain.some(
      (s) => s.name === "maybeSingle" || s.name === "single",
    );
    const asksBack = chain.some((s) => s.name === "select");
    const columns = columnsOf(name, chain);

    if (kind === "insert") {
      const raw = chain.find((s) => s.name === "insert")!.args[0];
      const incoming = (Array.isArray(raw) ? raw : [raw]) as Row[];
      const written: Row[] = [];
      for (const given of incoming) {
        for (const key of Object.keys(given)) checkColumn(name, key);
        const stamp = now().toISOString();
        const row: Row = {
          id: nextId(),
          created_at: stamp,
          ...(name === "whatsapp_messages"
            ? { error: null, media: null, sent_at: null }
            : {}),
          ...given,
        };
        written.push(row);
      }
      rows.push(...written);
      const back = written.map((r) => project(r, columns));
      return {
        data: asksBack ? (wantsOne ? (back[0] ?? null) : back) : null,
        error: null,
      };
    }

    const tests = filtersOf(name, chain);
    const matching = rows.filter((r) => tests.every((t) => t(r)));

    if (kind === "update") {
      const patch = chain.find((s) => s.name === "update")!.args[0] as Row;
      for (const key of Object.keys(patch)) checkColumn(name, key);
      options.beforeUpdate?.(name);
      // The rows are matched AFTER `beforeUpdate`, as the database matches at
      // the moment the statement runs.
      const hit = rows.filter((r) => tests.every((t) => t(r)));
      for (const row of hit) Object.assign(row, patch);
      const back = hit.map((r) => project(r, columns));
      return {
        data: asksBack ? (wantsOne ? (back[0] ?? null) : back) : null,
        error: null,
      };
    }

    if (kind === "delete") {
      // The rows are matched at the moment the statement runs, as for an update.
      options.beforeUpdate?.(name);
      const hit = rows.filter((r) => tests.every((t) => t(r)));
      for (const row of hit) rows.splice(rows.indexOf(row), 1);
      if (name === "whatsapp_conversations") {
        // `ON DELETE CASCADE` of `whatsapp_messages.conversation_id`.
        const gone = new Set(hit.map((r) => r.id));
        const messages = table("whatsapp_messages");
        for (let i = messages.length - 1; i >= 0; i -= 1) {
          if (gone.has(messages[i]!.conversation_id)) messages.splice(i, 1);
        }
      }
      const back = hit.map((r) => project(r, columns));
      return {
        data: asksBack ? (wantsOne ? (back[0] ?? null) : back) : null,
        error: null,
      };
    }

    let found = sorted(name, matching, chain);
    const range = chain.find((s) => s.name === "range")?.args as
      [number, number] | undefined;
    if (range) found = found.slice(range[0], range[1] + 1);
    const limit = chain.find((s) => s.name === "limit")?.args[0];
    if (typeof limit === "number") found = found.slice(0, limit);
    const out = found.map((r) => project(r, columns));
    return { data: wantsOne ? (out[0] ?? null) : out, error: null };
  });

  const rpc = async (name: string, args: Row) => {
    rpcs.push({ name, args });
    if (name !== "record_whatsapp_inbound") {
      return { data: null, error: { message: `no function ${name}` } };
    }
    if (options.failRpc) {
      return { data: null, error: { message: "boom", code: "XX000" } };
    }
    return { data: recordInbound(args), error: null };
  };

  /** The SQL function, in TypeScript (see the header). */
  function recordInbound(args: Row) {
    const messages = table("whatsapp_messages");
    const conversations = table("whatsapp_conversations");
    const sent = (args.p_sent_at as string | null) ?? now().toISOString();
    const preview = String(args.p_preview ?? "").slice(0, 200);

    const existing = messages.find((m) => m.provider_id === args.p_provider_id);
    if (existing) {
      return [
        {
          conversation_id: existing.conversation_id,
          message_id: existing.id,
          inserted: false,
        },
      ];
    }

    let conversation = conversations.find((c) => c.phone === args.p_phone);
    const profile =
      typeof args.p_profile_name === "string" && args.p_profile_name.trim()
        ? args.p_profile_name.trim().slice(0, 200)
        : null;
    if (!conversation) {
      conversation = {
        id: nextId(),
        phone: args.p_phone,
        contact_id: args.p_contact_id ?? null,
        profile_name: profile,
        status: "open",
        handler: "team",
        last_inbound_at: null,
        last_message_at: null,
        last_message_preview: null,
        last_message_direction: null,
        unread_count: 0,
        unanswered_since: null,
        alerted_at: null,
        welcomed_at: null,
        created_at: now().toISOString(),
        updated_at: now().toISOString(),
      };
      conversations.push(conversation);
    } else {
      conversation.profile_name = profile ?? conversation.profile_name;
      // A look-up that was made (`p_contact_resolved`) is an answer, NULL
      // included; one that was not leaves the link as it is.
      const found = (args.p_contact_id as string | null) ?? null;
      conversation.contact_id =
        args.p_contact_resolved === true
          ? found
          : (found ?? conversation.contact_id);
    }

    const message: Row = {
      id: nextId(),
      conversation_id: conversation.id,
      direction: "in",
      author: "client",
      author_user_id: null,
      kind: args.p_kind,
      body: typeof args.p_body === "string" ? args.p_body.slice(0, 4096) : null,
      media: args.p_media ?? null,
      provider_id: args.p_provider_id,
      reply_to_provider_id: args.p_reply_to_provider_id ?? null,
      status: "received",
      error: null,
      sent_at: sent,
      created_at: now().toISOString(),
    };
    messages.push(message);

    const later = (a: unknown, b: string) =>
      a === null || a === undefined ? b : compare(a, b) >= 0 ? String(a) : b;
    const earlier = (a: unknown, b: string) =>
      a === null || a === undefined ? b : compare(a, b) <= 0 ? String(a) : b;
    const newest =
      conversation.last_message_at === null ||
      compare(sent, String(conversation.last_message_at)) >= 0;
    // A reaction is stored and shown on the list, and is nothing to answer.
    const answerable = args.p_kind !== "reaction";
    if (answerable) {
      conversation.status = "open";
      conversation.last_inbound_at = later(conversation.last_inbound_at, sent);
    }
    conversation.last_message_at = later(conversation.last_message_at, sent);
    if (newest) {
      conversation.last_message_preview = preview;
      conversation.last_message_direction = "in";
    }
    if (answerable) {
      conversation.unread_count = (conversation.unread_count as number) + 1;
      const wasEmpty =
        conversation.unanswered_since === null ||
        conversation.unanswered_since === undefined;
      conversation.unanswered_since = earlier(
        conversation.unanswered_since,
        sent,
      );
      if (wasEmpty) conversation.alerted_at = null;
    }
    conversation.updated_at = now().toISOString();

    return [
      {
        conversation_id: conversation.id,
        message_id: message.id,
        inserted: true,
      },
    ];
  }

  Object.assign(built.db, { rpc });
  return { ...built, rpcs };
}
