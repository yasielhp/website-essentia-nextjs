import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, normalize, relative } from "node:path";

/**
 * Who touches the WhatsApp inbox, read from the SOURCE (the app, the scripts,
 * `i18n/` and the files at the root of the repository, tests and scratch
 * files aside). The two tables hold what clients wrote to the centre (health
 * matters included, on their own account), the private bucket holds the files
 * they sent, and the one function of the database writes what arrives: they are
 * named by a short list of server modules, and by nothing that runs in the
 * browser.
 *
 *  - `whatsapp_conversations` is read by the dashboard's reads (`read.ts`) and
 *    written by the two modules that move a conversation: the reply
 *    (`send.ts`, which answers it) and the state changes (`state.ts`: read,
 *    close, reopen). The webhook never names it: it reaches the table only
 *    through `record_whatsapp_inbound`.
 *  - `whatsapp_messages` is written by `send.ts` (the team's reply in free
 *    text, an INSERT through the client), `media-send.ts` (the team's reply
 *    with a photo or an audio, since 2026-12-07) and `template-send.ts` (the
 *    team's reply with a template): three INSERTs for the same act, answering,
 *    which share how a send is closed, `settleSend` of `send.ts`), `store.ts`
 *    (the delivery state of what was sent, a conditioned UPDATE) and
 *    `media.ts` (where the copy of a file stands, a conditioned UPDATE); read
 *    by `read.ts` too. `template-send.ts` only READS `whatsapp_conversations`:
 *    the conversation is moved by `send.ts` (`moveAfterAccepted`).
 *  - ONE module deletes: `retention.ts`, the cron's 12-month retention (from
 *    the last message of a conversation), which deletes `whatsapp_conversations`
 *    rows only (their messages go with them by the foreign key's cascade, so it
 *    never names `whatsapp_messages`) and removes the files of the conversation
 *    from the bucket first. Nothing else deletes from either table or removes a
 *    file.
 *  - `alert.ts` (the email to the office about clients who wait) writes ONE
 *    thing: `alerted_at` of a conversation, as a claim before it sends, and
 *    gives it back when Resend refuses. It reads ids, the number, the profile
 *    name and the start of the wait, and never the text of a message or the
 *    list's last line. `cron.ts` only runs the jobs of the cron.
 *  - `record_whatsapp_inbound` is called by `store.ts` and by nothing else:
 *    an inbound message enters through one door, idempotent by Meta's id.
 *  - The bucket `whatsapp-media` is named by `bucket.ts` alone (a small module
 *    handed the storage), and reached through `mediaBucket(` by `media.ts` (the
 *    copy of what a client sent), `media-send.ts` (the copy of what the team
 *    sends, kept before it goes), `read.ts` (the signed address) and
 *    `retention.ts`. Nothing else holds it.
 *  - `admin-call.ts` is the only module that makes the database client for the
 *    dashboard's calls: `read.ts`, `send.ts` and `state.ts` get it through
 *    `call.db`, after the role check, inside the deadline. The webhook is
 *    handed its client by its route and has no session to check.
 *  - Nothing the browser loads names any of it, calls `.rpc(`, or imports a
 *    server module of the inbox: the screen loads only the PURE modules
 *    (`types.ts` and the rules next to it), which import nothing server-side.
 *
 * HOW A NEW TOUCHER GETS ADDED (the cron, the template reply, the context of
 * a contact...): put it in a SERVER module that checks who is asking (or is a
 * cron with its secret) and uses the service key, add its path to the list of
 * the table it touches ON PURPOSE, and say in its own header why.
 *
 * WHAT IT CATCHES, in the modules that touch a database client: a write of
 * either table by name, a table name kept in a variable, a property or a
 * default, any `from(` whose first argument is not a plain word, a client made
 * outside the door, `.rpc(` on the browser's side.
 *
 * WHAT IT CANNOT CATCH: a raw REST call with the service key; a helper handed
 * the client AND the table name together; a name put together out of two
 * strings. Being text, it cannot see what is built at run time.
 *
 * THIS IS A REMINDER, NOT THE BARRIER. The barrier is
 * `insforge/migrations/20261207_whatsapp_inbox.sql`: row level security with
 * no policy, every privilege of both tables revoked from the browser's roles,
 * EXECUTE of the function revoked from PUBLIC, `anon` and `authenticated`, and
 * a bucket with no policy.
 */

const ROOT = join(import.meta.dir, "..", "..", "..", "..");
const SOURCE = /\.(tsx?|jsx?|mjs|cjs)$/;
const TEST = /\.test\.(tsx?|jsx?|mjs|cjs)$/;
const isSource = (name: string) =>
  SOURCE.test(name) &&
  !TEST.test(name) &&
  !/\.d\.(c|m)?ts$/.test(name) &&
  !name.startsWith(".");
const under = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return under(path);
    return isSource(entry.name) ? [path] : [];
  });
const all = [
  ...under(join(ROOT, "app")),
  ...under(join(ROOT, "scripts")),
  ...under(join(ROOT, "i18n")),
  ...readdirSync(ROOT, { withFileTypes: true })
    .filter((entry) => entry.isFile() && isSource(entry.name))
    .map((entry) => join(ROOT, entry.name)),
]
  .map((path) => relative(ROOT, path))
  .sort();
const known = new Set(all);
/** The stand-ins the tests of the inbox are built on: they carry the function's logic and name it. */
const SUPPORT = /\/(fake-[^/]+|[^/]+-harness)\.ts$/;
const production = all.filter((path) => !SUPPORT.test(path));
const cache = new Map<string, string>();
const read = (path: string) => {
  if (!cache.has(path)) cache.set(path, readFileSync(join(ROOT, path), "utf8"));
  return cache.get(path)!;
};

const DIR = "app/lib/whatsapp/inbox/";
const CALL = `${DIR}admin-call.ts`;
const READ = `${DIR}read.ts`;
const SEND = `${DIR}send.ts`;
const STATE = `${DIR}state.ts`;
const STORE = `${DIR}store.ts`;
const ALERT = `${DIR}alert.ts`;
const RETENTION = `${DIR}retention.ts`;
const CRON = `${DIR}cron.ts`;
const CONTEXT = `${DIR}contact-conversation.ts`;
const TEMPLATE_SEND = `${DIR}template-send.ts`;
const TEMPLATE_SOURCE = `${DIR}template-source.ts`;
const MEDIA = `${DIR}media.ts`;
const MEDIA_SEND = `${DIR}media-send.ts`;
const WELCOME = `${DIR}welcome.ts`;
const WELCOME_SETTINGS = `${DIR}welcome-settings.ts`;
const BUCKET = `${DIR}bucket.ts`;
const WEBHOOK = "app/api/webhooks/whatsapp/route.ts";

/** Every server module of the inbox: what a browser must never load. */
const SERVER_MODULES = [
  CALL,
  READ,
  SEND,
  STATE,
  STORE,
  MEDIA,
  BUCKET,
  TEMPLATE_SEND,
  TEMPLATE_SOURCE,
  ALERT,
  RETENTION,
  CRON,
  CONTEXT,
  WELCOME,
  WELCOME_SETTINGS,
];
/**
 * The modules of the inbox a browser MAY load, and all that reaches. They
 * import no client, no `next/server`, no `node:` module and nothing of the
 * session.
 */
const PURE = [
  "types",
  "window",
  "preview",
  "plain-text",
  "hours",
  "delivery",
  "media-types",
  "cursor",
  "search",
  "inbound",
  "template-rules",
  "welcome-rules",
].map((name) => `${DIR}${name}.ts`);

/** Each table and the modules that name it in a `from(`, and the ones that write it. */
const TOUCHERS: Record<string, string[]> = {
  whatsapp_conversations: [
    ALERT,
    CONTEXT,
    MEDIA_SEND,
    READ,
    RETENTION,
    SEND,
    STATE,
    TEMPLATE_SEND,
    WELCOME,
  ],
  whatsapp_messages: [
    MEDIA_SEND,
    MEDIA,
    READ,
    SEND,
    // Reads only: whether something of hers was stored after what was drawn.
    STATE,
    STORE,
    TEMPLATE_SEND,
    WELCOME,
  ],
};
const WRITERS: Record<string, string[]> = {
  whatsapp_conversations: [ALERT, RETENTION, SEND, STATE, WELCOME],
  whatsapp_messages: [MEDIA_SEND, MEDIA, SEND, STORE, TEMPLATE_SEND, WELCOME],
};
const TABLES = Object.keys(TOUCHERS);
const FUNCTION = "record_whatsapp_inbound";
const BUCKET_NAME = "whatsapp-media";

const named = (table: string) => `["'\`]${table}["'\`]`;
const touches = (table: string) =>
  new RegExp(`from\\(\\s*${named(table)}\\s*\\)`);
/** `from(table)` that does not go straight on to `.select(`: any write, or a builder kept for later. */
const notARead = (table: string) =>
  new RegExp(`from\\(\\s*${named(table)}\\s*\\)(?!\\s*\\.select\\()`);
const verb = (table: string, name: string) =>
  new RegExp(`from\\(\\s*${named(table)}\\s*\\)\\s*\\.${name}\\s*\\(`);
const aliased = (table: string) =>
  new RegExp(
    `(?<![=!<>])=\\s*${named(table)}|[\\w$\\]?]\\s*:\\s*${named(table)}`,
  );
const usesDatabase = (source: string) =>
  /@supabase\/[\w./-]+["']|insforge(-admin|-public)?["']|getAdminClient|\.from\s*\(/.test(
    source,
  );
const holdsClient = (source: string) =>
  /@insforge\/sdk["']|@supabase\/[\w./-]+["']|insforge(-admin|-public)?["']|getAdminClient/.test(
    source,
  );
const NON_LITERAL_FROM =
  /(?<!\bArray)(?<!\bBuffer)(?<!\bUint8Array)(?<!\bgsap)\.from\s*(?:<[^>]*>)?\s*\(\s*(?!(?:"\w+"|'\w+'|`\w+`)\s*[,)])/g;
const queriesATable = (source: string) =>
  /\.from\s*(?:<[^>]*>)?\s*\(\s*["'`]\w+["'`]\s*\)\s*\.(?:select|insert|update|upsert|delete)\b/.test(
    source,
  );
const nonLiteralFroms = (source: string) =>
  holdsClient(source) || queriesATable(source)
    ? (source.match(NON_LITERAL_FROM)?.length ?? 0)
    : 0;
const BROWSER_CLIENT = /from\s+["']@\/?lib\/insforge(-public)?["']/;
const RPC_CALL = /\.rpc\s*(<[^>]*>)?\s*\(/;
const callsRpc = (fn: string) =>
  new RegExp(`\\.rpc\\s*(?:<[^>]*>)?\\s*\\(\\s*["'\`]${fn}["'\`]`);

const ALIASES: [string, string][] = [
  ["@/", "app/"],
  ["@components/", "app/components/"],
  ["@data/", "app/data/"],
  ["@lib/", "app/lib/"],
  ["@sections/", "app/components/sections/"],
];

function resolve(from: string, spec: string): string | null {
  let base: string | null = null;
  if (spec.startsWith(".")) base = normalize(join(dirname(from), spec));
  else {
    const alias = ALIASES.find(([prefix]) => spec.startsWith(prefix));
    if (alias) base = alias[1] + spec.slice(alias[0].length);
  }
  if (base === null) return null;
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
  ]) {
    if (known.has(candidate)) return candidate;
  }
  return null;
}

/** What a module brings in: `import … from`, `export … from`, a bare `import "…"` and `import("…")`. A type import is erased. */
const IMPORTS =
  /(?:^|[\s;])(?:import|export)\s+(type\s+)?(?:[^'";]*?\sfrom\s*)?["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/g;
function importsOf(path: string): string[] {
  const out: string[] = [];
  for (const m of read(path).matchAll(IMPORTS)) {
    if (m[1]) continue;
    const target = resolve(path, m[2] ?? m[3]!);
    if (target) out.push(target);
  }
  return out;
}

const directive = (source: string, name: string) =>
  new RegExp(`^\\s*["']use ${name}["']`, "m").test(source);

/** Everything `start` reaches through its imports, up to a `"use server"` module (a client gets only a reference to it). */
function reach(start: string[]): Set<string> {
  const seen = new Set<string>();
  const queue = [...start];
  while (queue.length > 0) {
    const path = queue.pop()!;
    if (seen.has(path)) continue;
    seen.add(path);
    for (const next of importsOf(path)) {
      if (!seen.has(next) && !directive(read(next), "server")) queue.push(next);
    }
  }
  return seen;
}

/** The browser's side: every `"use client"` module, what it imports, and every module that holds the browser's client. */
const browser = reach(
  all.filter((path) => {
    const source = read(path);
    return directive(source, "client") || BROWSER_CLIENT.test(source);
  }),
);

describe("what this test reads", () => {
  test("it reads the app, the scripts and the root, tests and scratch files aside", () => {
    expect(all).toContain("proxy.ts");
    expect(all).toContain(WEBHOOK);
    for (const path of [...SERVER_MODULES, ...PURE]) {
      expect(all).toContain(path);
    }
    expect(all.some((path) => path.includes(".test."))).toBe(false);
    expect(all.length).toBeGreaterThan(500);
  });

  test("it follows the browser's side far enough to mean something", () => {
    expect(browser.size).toBeGreaterThan(50);
  });
});

describe("who names the two tables", () => {
  test.each(TABLES)(
    "%s is named by the modules on its list and by nothing else",
    (table) => {
      expect(all.filter((path) => touches(table).test(read(path)))).toEqual(
        TOUCHERS[table]!,
      );
    },
  );

  test.each(TABLES)(
    "%s is written by the modules on its list and by nothing else",
    (table) => {
      expect(all.filter((path) => notARead(table).test(read(path)))).toEqual(
        WRITERS[table]!,
      );
    },
  );

  test("the writers are subsets of the touchers: nobody writes what it does not name", () => {
    for (const table of TABLES) {
      for (const path of WRITERS[table]!) {
        expect(TOUCHERS[table]).toContain(path);
      }
    }
  });

  test("none of them goes under another name, in any module that touches a database client", () => {
    expect(
      all.filter(
        (path) =>
          usesDatabase(read(path)) &&
          TABLES.some((table) => aliased(table).test(read(path))),
      ),
    ).toEqual([]);
  });

  test("the inbox's modules name every table they use as plain text: no `from(x)` with a name in a variable", () => {
    for (const path of SERVER_MODULES) {
      expect({ path, found: nonLiteralFroms(read(path)) }).toEqual({
        path,
        found: 0,
      });
    }
  });

  test("the only INSERTs through the client are the team's three ways of replying (free text, a photo or an audio, and a template) and the automatic welcome", () => {
    expect(
      all.filter((path) =>
        TABLES.some((table) => verb(table, "insert").test(read(path))),
      ),
    ).toEqual([MEDIA_SEND, SEND, TEMPLATE_SEND, WELCOME]);
    for (const table of TABLES) {
      expect({
        table,
        name: "upsert",
        found: all.filter((path) => verb(table, "upsert").test(read(path))),
      }).toEqual({ table, name: "upsert", found: [] });
      // The only delete is the retention's, and of conversations alone.
      expect({
        table,
        name: "delete",
        found: all.filter((path) => verb(table, "delete").test(read(path))),
      }).toEqual({
        table,
        name: "delete",
        found: table === "whatsapp_conversations" ? [RETENTION] : [],
      });
    }
  });

  test("only the retention deletes: `.delete(` is in `retention.ts` and in no other module of the inbox", () => {
    // (The stand-ins of the tests are not the app: a `Set.delete` in one is not a deletion.)
    for (const path of production.filter((p) => p.startsWith(DIR))) {
      expect({ path, deletes: /\.delete\s*\(/.test(read(path)) }).toEqual({
        path,
        deletes: path === RETENTION,
      });
    }
  });

  test("the retention deletes conversations and never names the messages' table: they go with their conversation, by the foreign key", () => {
    expect(
      all.filter((path) =>
        verb("whatsapp_conversations", "delete").test(read(path)),
      ),
    ).toEqual([RETENTION]);
    expect(touches("whatsapp_messages").test(read(RETENTION))).toBe(false);
  });

  test("only the retention removes a conversation's files; a file send that did not go takes its own copy out again, and nothing else removes one", () => {
    expect(
      production.filter(
        (path) => path.startsWith(DIR) && /\.remove\s*\(/.test(read(path)),
      ),
    ).toEqual([MEDIA_SEND, RETENTION]);
    // The send removes ONE path, the one it has just written, and only on the
    // ways out where no message was written.
    expect(read(MEDIA_SEND).match(/\.remove\s*\(/g)).toHaveLength(1);
    expect(read(MEDIA_SEND)).toContain("bucket.remove([path])");
  });

  test("the alert never selects the text of a message nor the list's last line", () => {
    const source = read(ALERT);
    expect(touches("whatsapp_messages").test(source)).toBe(false);
    expect(source).not.toMatch(/last_message_preview|\bbody\b/);
  });

  test("the webhook's route names neither table: it reaches them through `store.ts` and `media.ts`", () => {
    const route = read(WEBHOOK);
    // In a query, that is: its comments say what it does with them.
    for (const table of TABLES) expect(touches(table).test(route)).toBe(false);
    expect(route).toContain("recordInboundPayload(");
    // The inbox has a deadline of its own, so a database that holds it cannot
    // hold the delivery states behind it.
    expect(route).toContain("withinDeadline(");
    expect(route).toContain("recordInboxStatus(");
    expect(route).toContain("scheduleMediaStorage(");
  });
});

describe("the function that records what arrives", () => {
  test(`${FUNCTION} is named by \`store.ts\` and by nothing else`, () => {
    expect(production.filter((path) => read(path).includes(FUNCTION))).toEqual([
      STORE,
    ]);
    expect(
      production.filter((path) => callsRpc(FUNCTION).test(read(path))),
    ).toEqual([STORE]);
  });

  test("`store.ts` calls it by its literal name, and no module of the inbox calls `.rpc(` any other way", () => {
    for (const path of all.filter((p) => p.startsWith(DIR))) {
      const source = read(path);
      const count = source.match(new RegExp(RPC_CALL, "g"))?.length ?? 0;
      expect({ path, count }).toEqual({ path, count: path === STORE ? 1 : 0 });
    }
  });
});

describe("the private bucket", () => {
  test(`the name \`${BUCKET_NAME}\` is written in \`bucket.ts\` alone`, () => {
    expect(all.filter((path) => read(path).includes(BUCKET_NAME))).toEqual([
      BUCKET,
    ]);
  });

  test("the bucket is reached through `mediaBucket(` by the copy, the team's file send, the signed address and the retention, and by nothing else", () => {
    expect(
      all.filter(
        (path) => path !== BUCKET && /\bmediaBucket\s*\(/.test(read(path)),
      ),
    ).toEqual([MEDIA_SEND, MEDIA, READ, RETENTION]);
  });

  test("the module of the bucket holds no database client, so the scan of `from(` has nothing to count in it", () => {
    expect(holdsClient(read(BUCKET))).toBe(false);
    expect(queriesATable(read(BUCKET))).toBe(false);
  });

  test("a file is uploaded by the copy (`media.ts`) and by the team's file send (`media-send.ts`), never from the browser's side", () => {
    expect(
      all.filter(
        (path) => /\.upload\s*\(/.test(read(path)) && path.startsWith(DIR),
      ),
    ).toEqual([MEDIA_SEND, MEDIA]);
  });
});

describe("the door", () => {
  const makesClient = (source: string) =>
    /getAdminClient\s*\(|@\/lib\/insforge-admin/.test(source) &&
    /getAdminClient\s*\(/.test(source);

  test("only `admin-call.ts` makes the client for the dashboard's calls", () => {
    expect({
      door: makesClient(read(CALL)),
      read: makesClient(read(READ)),
      send: makesClient(read(SEND)),
      state: makesClient(read(STATE)),
      templateSend: makesClient(read(TEMPLATE_SEND)),
      templateSource: makesClient(read(TEMPLATE_SOURCE)),
      alert: makesClient(read(ALERT)),
      retention: makesClient(read(RETENTION)),
      cron: makesClient(read(CRON)),
      context: makesClient(read(CONTEXT)),
    }).toEqual({
      door: true,
      read: false,
      send: false,
      state: false,
      templateSend: false,
      templateSource: false,
      alert: false,
      retention: false,
      cron: false,
      context: false,
    });
    // And none of them even imports it: they are handed `call.db`.
    for (const path of [
      READ,
      SEND,
      STATE,
      TEMPLATE_SEND,
      TEMPLATE_SOURCE,
      CONTEXT,
    ]) {
      expect(/insforge-admin|getAdminClient/.test(read(path))).toBe(false);
    }
  });

  test("the modules of the webhook and of the cron are handed the client, never make it (a type import is all they say of it)", () => {
    for (const path of [STORE, MEDIA, ALERT, RETENTION, CRON]) {
      expect({ path, makes: /getAdminClient\s*\(/.test(read(path)) }).toEqual({
        path,
        makes: false,
      });
    }
  });

  test("every call of the dashboard goes through the door with the caller's token, and the counts are the ones written", () => {
    const door = (path: string) =>
      read(path).match(/\basInboxAdmin\(\s*accessToken\b/g)?.length ?? 0;
    expect({
      read: door(READ),
      send: door(SEND),
      templateSend: door(TEMPLATE_SEND),
      state: door(STATE),
      // The template source is handed the call: it never opens a door itself.
      templateSource: door(TEMPLATE_SOURCE),
      // Nobody is signed in for the cron: its route holds the secret and hands
      // the client over; its modules open no door of the dashboard's either.
      alert: door(ALERT),
      retention: door(RETENTION),
      cron: door(CRON),
      // One read: the conversation of a contact.
      context: door(CONTEXT),
    }).toEqual({
      read: 5,
      send: 1,
      templateSend: 1,
      // Mark read (and attended) and copy a file again: nothing closes.
      state: 2,
      templateSource: 0,
      alert: 0,
      retention: 0,
      cron: 0,
      context: 1,
    });
  });

  test("the role is administrator and nothing else", () => {
    const source = read(CALL);
    expect(source).toContain("requireRole(accessToken, ADMIN_ROLES)");
    expect(source).not.toMatch(/DASHBOARD_ROLES|"staff"|"partner"/);
  });

  test("`read.ts`, `contact-conversation.ts` and `template-source.ts` are read only: no write, no function call, no mark that a write was begun", () => {
    for (const path of [READ, CONTEXT, TEMPLATE_SOURCE]) {
      const source = read(path);
      expect({
        path,
        writes: /\.(insert|update|upsert|delete)\s*\(/.test(source),
        rpc: RPC_CALL.test(source),
        wrote: /\.wrote\b/.test(source),
      }).toEqual({ path, writes: false, rpc: false, wrote: false });
    }
  });

  test("the modules of the dashboard's calls are the server's: no client directive, no browser client", () => {
    for (const path of SERVER_MODULES) {
      const source = read(path);
      expect({
        path,
        client: directive(source, "client"),
        browserClient: BROWSER_CLIENT.test(source),
      }).toEqual({ path, client: false, browserClient: false });
    }
  });
});

describe("the browser's side", () => {
  test("nothing the browser loads names a table, the function or the bucket", () => {
    const names = [...TABLES, FUNCTION, BUCKET_NAME];
    expect(
      [...browser].filter((path) =>
        names.some((name) => read(path).includes(name)),
      ),
    ).toEqual([]);
  });

  test("nothing the browser loads calls `.rpc(` of any name (also held, for the whole app, by public-definer-functions.test.ts)", () => {
    expect([...browser].filter((path) => RPC_CALL.test(read(path)))).toEqual(
      [],
    );
  });

  test("no server module of the inbox is reachable from the browser's side", () => {
    expect(SERVER_MODULES.filter((path) => browser.has(path))).toEqual([]);
  });

  test("what the screen may load imports nothing server-side", () => {
    for (const path of reach(PURE)) {
      const source = read(path);
      expect({
        path,
        server:
          /insforge-admin|getAdminClient|next\/server|node:|auth-guard|@supabase\//.test(
            source,
          ),
        serverModule: SERVER_MODULES.includes(path),
      }).toEqual({ path, server: false, serverModule: false });
    }
  });

  test("the client of the webhook's route is the admin client, never the browser's", () => {
    expect(BROWSER_CLIENT.test(read(WEBHOOK))).toBe(false);
  });
});
