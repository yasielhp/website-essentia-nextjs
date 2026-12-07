import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, normalize, relative } from "node:path";

/**
 * Who touches the WhatsApp agent's tables, read from the SOURCE (the app, the
 * scripts, `i18n/` and the files at the root of the repository, tests and
 * scratch files aside). The three tables hold the prompt that decides what the
 * agent says to clients, test conversations that may carry a real client's
 * bookings, and the team's opinions, so each is named by ONE server module
 * that asks who is calling, and by nothing that runs in the browser.
 *
 *  - `whatsapp_agent_prompts` is named only by `prompts.ts`. It inserts a draft
 *    (or restores one), rewrites a draft in place, publishes it and archives
 *    the ones it replaces: never a delete, because the history IS the table.
 *  - `whatsapp_agent_playground_sessions` is named only by `playground.ts`
 *    (create, the save of a turn, the reads). The ratings read a conversation
 *    through `readOwnSession`, and the prompt's text comes from
 *    `resolveRunPrompt`, so neither of those modules names the other's table.
 *  - `whatsapp_agent_feedback` is named only by `feedback.ts`.
 *  - `whatsapp_agent_api_keys` (the model's key, SEALED: its own migration,
 *    `20261207_whatsapp_agent_api_key.sql`) is named only by `api-key.ts`,
 *    which reads it and upserts it. The key is read for a call of the model
 *    through `resolveAgentApiKey(call)`, inside the caller's own door.
 *  - NOTHING DELETES from any of them, and no agent module deletes anything.
 *
 * What else the agent's modules may name is pinned too, module by module
 * (`TABLES_OF`): the playground READS `contacts` (who the pretend client is)
 * and the tools READ `service_tiers` and `bookings`. Nothing in this folder
 * writes a booking, a contact, a conversation or a message: phase 2a is a
 * rehearsal, and the day it is connected to WhatsApp (2b) the module that does
 * so has to be added here on purpose.
 *
 * HOW A NEW WRITER GETS ADDED: put the write in a SERVER module that goes
 * through `asAdmin` (the only module of this folder that makes the database
 * client is `admin-call.ts`, after the role check), add its path and the table
 * to `TABLES_OF` and, if it is the table's one writer, to `OWNER`.
 *
 * WHAT IT CANNOT CATCH: a raw REST call to the database, a function of the
 * database that writes the tables (`.rpc(` is refused in this folder and on the
 * browser's side outright), a helper handed the client and a table NAME
 * together that queries nothing by a literal name itself, and anything built at
 * run time. THIS IS A REMINDER, NOT THE BARRIER. The barrier is
 * `insforge/migrations/20261207_whatsapp_agent.sql`: row level security with no
 * policy and the writes revoked from the browser's roles on all three tables.
 */

const ROOT = join(import.meta.dir, "..", "..", "..", "..");
const SOURCE = /\.(tsx?|jsx?|mjs|cjs)$/;
const TEST = /\.test\.(tsx?|jsx?|mjs|cjs)$/;
const isSource = (name: string) =>
  SOURCE.test(name) &&
  !TEST.test(name) &&
  !/\.d\.(c|m)?ts$/.test(name) &&
  // Somebody's scratch file (`.wa-*.tmp.ts`) is not the app.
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
const cache = new Map<string, string>();
const read = (path: string) => {
  if (!cache.has(path)) cache.set(path, readFileSync(join(ROOT, path), "utf8"));
  return cache.get(path)!;
};

const DIR = "app/lib/whatsapp/agent/";
const PROMPTS = `${DIR}prompts.ts`;
const PLAYGROUND = `${DIR}playground.ts`;
const FEEDBACK = `${DIR}feedback.ts`;
const CALL = `${DIR}admin-call.ts`;
const MODEL = `${DIR}model.ts`;
const TOOLS = `${DIR}tools.ts`;
const SUGGEST = `${DIR}suggest.ts`;
const SUGGEST_PROMPT = `${DIR}suggest-prompt.ts`;
const API_KEY = `${DIR}api-key.ts`;
const KEY_CIPHER = `${DIR}key-cipher.ts`;
const DOOR = "app/actions/whatsapp-agent.ts";
const ROUTE = "app/api/dashboard/whatsapp-agent/turn/route.ts";
const SUGGEST_ROUTE = "app/api/dashboard/whatsapp-agent/suggest/route.ts";

/**
 * The pure modules the SCREENS import (the editor, the playground, the
 * ratings, the corrections): they run in the browser, so none of them may
 * reach a server-only module, the database or the model. Each is listed by
 * name on purpose: a new one is added here in the same change.
 */
const SCREEN_PURE = [
  "prompt-diff",
  "plain-text",
  "limits",
  "screen-format",
  "route-client",
  "rating-state",
  "editor-state",
  "playground-state",
  "corrections-state",
  "rerun",
  "diff-collapse",
  "api-key-shape",
].map((name) => `${DIR}${name}.ts`);

/** Test support: it replaces the database and the session check, and is never imported by the app. */
const SUPPORT = [`${DIR}agent-harness.ts`, `${DIR}fake-agent-db.ts`];

const T_PROMPTS = "whatsapp_agent_prompts";
const T_SESSIONS = "whatsapp_agent_playground_sessions";
const T_FEEDBACK = "whatsapp_agent_feedback";
const T_KEYS = "whatsapp_agent_api_keys";
const TABLES = [T_PROMPTS, T_SESSIONS, T_FEEDBACK, T_KEYS];

/** The one module that names each table, and writes it. */
const OWNER: Record<string, string> = {
  [T_PROMPTS]: PROMPTS,
  [T_SESSIONS]: PLAYGROUND,
  [T_FEEDBACK]: FEEDBACK,
  [T_KEYS]: API_KEY,
};

/**
 * Every table each non-test module of the agent's folder queries, by name:
 * read on 2026-12-07. A module that is not here queries none. `contacts`,
 * `service_tiers` and `bookings` are READ ONLY (`selectsOnly`).
 */
const TABLES_OF: Record<string, string[]> = {
  [PROMPTS]: [T_PROMPTS],
  [PLAYGROUND]: [T_SESSIONS, "contacts"],
  [FEEDBACK]: [T_FEEDBACK],
  [API_KEY]: [T_KEYS],
  [TOOLS]: ["service_tiers", "bookings"],
};
const READ_ONLY_TABLES = ["contacts", "service_tiers", "bookings"];

const named = (table: string) => `["'\`]${table}["'\`]`;
const touches = (table: string) =>
  new RegExp(`from\\(\\s*${named(table)}\\s*\\)`);
/** `from(table)` that does not go straight on to `.select(`. */
const notARead = (table: string) =>
  new RegExp(`from\\(\\s*${named(table)}\\s*\\)(?!\\s*\\.select\\()`);
const aliased = (table: string) =>
  new RegExp(
    `(?<![=!<>])=\\s*${named(table)}|[\\w$\\]?]\\s*:\\s*${named(table)}`,
  );
const usesDatabase = (source: string) =>
  /@supabase\/[\w./-]+["']|insforge(-admin|-public)?["']|getAdminClient|\.from\s*\(/.test(
    source,
  );
const aliasedInDbModule = (table: string, source: string) =>
  usesDatabase(source) && aliased(table).test(source);
/** `from(` or `from<T>(` whose first argument is not a plain string. */
const NON_LITERAL_FROM =
  /(?<!\bArray)(?<!\bBuffer)(?<!\bUint8Array)(?<!\bgsap)\.from\s*(?:<[^>]*>)?\s*\(\s*(?!(?:"\w+"|'\w+'|`\w+`)\s*[,)])/g;
/** The names a module queries by literal: `from("table")`. */
const tablesNamedBy = (source: string): string[] =>
  [
    ...source.matchAll(
      /\.from\s*(?:<[^>]*>)?\s*\(\s*["'`](\w+)["'`]\s*\)\s*\.(?:select|insert|update|upsert|delete)\b/g,
    ),
  ].map((m) => m[1]!);
const BROWSER_CLIENT = /from\s+["']@\/?lib\/insforge(-public)?["']/;
const RPC_CALL = /\.rpc\s*(<[^>]*>)?\s*\(/;
const RPC_ALIAS =
  /\{[^}]*\brpc\b[^}]*\}\s*=|\[\s*["'`]rpc["'`]\s*\]|\.rpc\b(?!\s*(?:<[^>]*>)?\s*\()/;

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

/**
 * Everything `start` reaches through its imports, up to a `"use server"`
 * module (of which a client only gets a reference).
 */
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

/** The browser's side: every `"use client"` module and everything it imports. */
const browser = reach(
  all.filter((path) => {
    const source = read(path);
    return directive(source, "client") || BROWSER_CLIENT.test(source);
  }),
);

/** The agent's own modules (not tests, not test support). */
const agentModules = all.filter(
  (path) => path.startsWith(DIR) && !SUPPORT.includes(path),
);

describe("what this test reads", () => {
  test("it reads the app, the scripts and the root, tests and scratch files aside", () => {
    expect(all).toContain("proxy.ts");
    expect(all).toContain("i18n/request.ts");
    for (const path of [
      PROMPTS,
      PLAYGROUND,
      FEEDBACK,
      CALL,
      MODEL,
      TOOLS,
      SUGGEST,
      SUGGEST_PROMPT,
      API_KEY,
      KEY_CIPHER,
      DOOR,
      ROUTE,
      SUGGEST_ROUTE,
      ...SCREEN_PURE,
      ...SUPPORT,
    ]) {
      expect(all).toContain(path);
    }
    expect(all.some((path) => path.includes(".test."))).toBe(false);
    expect(all.length).toBeGreaterThan(500);
  });

  test("it follows the browser's side far enough to mean something", () => {
    expect(browser.size).toBeGreaterThan(50);
  });

  test("the two migrations create exactly the four tables this test guards", () => {
    const created = [
      "20261207_whatsapp_agent.sql",
      "20261207_whatsapp_agent_api_key.sql",
    ].flatMap((file) =>
      [
        ...readFileSync(
          join(ROOT, "insforge/migrations", file),
          "utf8",
        ).matchAll(/CREATE TABLE IF NOT EXISTS public\.(\w+)/g),
      ].map((m) => m[1]!),
    );
    expect(created.sort()).toEqual([...TABLES].sort());
  });
});

describe("who names the agent's tables", () => {
  test.each(TABLES)(
    "%s is named by its one owner and by nothing else",
    (table) => {
      expect(all.filter((path) => touches(table).test(read(path)))).toEqual([
        OWNER[table],
      ]);
    },
  );

  test.each(TABLES)(
    "%s is not kept under another name in a module that has a database client",
    (table) => {
      expect(
        all.filter((path) => aliasedInDbModule(table, read(path))),
      ).toEqual([]);
    },
  );

  test("each module of the agent queries the tables on its list and no others, by literal name", () => {
    const found = Object.fromEntries(
      agentModules
        .map(
          (path) =>
            [path, [...new Set(tablesNamedBy(read(path)))].sort()] as const,
        )
        .filter(([, names]) => names.length > 0),
    );
    expect(found).toEqual(
      Object.fromEntries(
        Object.entries(TABLES_OF).map(([path, names]) => [
          path,
          [...names].sort(),
        ]),
      ),
    );
  });

  test("no `from(x)` with a name in a variable anywhere in the agent's folder (the pinned list of the coupons' guard stays as it is)", () => {
    expect(
      agentModules.filter(
        (path) => (read(path).match(NON_LITERAL_FROM) ?? []).length > 0,
      ),
    ).toEqual([]);
  });

  test("what is not the agent's own is only READ: contacts, session types, bookings", () => {
    for (const path of agentModules) {
      for (const table of READ_ONLY_TABLES) {
        expect({
          path,
          table,
          write: notARead(table).test(read(path)),
        }).toEqual({
          path,
          table,
          write: false,
        });
      }
    }
  });

  test("each of the agent's tables is written only by its owner (insert, update and upsert)", () => {
    for (const table of TABLES) {
      expect(all.filter((path) => notARead(table).test(read(path)))).toEqual([
        OWNER[table],
      ]);
    }
  });

  test("NOTHING DELETES: no `.delete(` in any module of the agent, and no delete of the three tables anywhere", () => {
    // `running.delete(id)` is a Set of the conversations being run, in memory:
    // the one `.delete(` that is not a query, and it is named.
    const queryDelete = /(?<!\brunning)\.delete\s*\(/;
    for (const path of agentModules) {
      expect({ path, deletes: queryDelete.test(read(path)) }).toEqual({
        path,
        deletes: false,
      });
    }
    for (const table of TABLES) {
      const deletes = new RegExp(
        `from\\(\\s*${named(table)}\\s*\\)\\s*\\.delete\\s*\\(`,
      );
      expect(all.filter((path) => deletes.test(read(path)))).toEqual([]);
    }
  });

  test("no function of the database is called by the agent (`.rpc(`)", () => {
    expect(
      agentModules.filter(
        (path) => RPC_CALL.test(read(path)) || RPC_ALIAS.test(read(path)),
      ),
    ).toEqual([]);
  });

  test("nothing writes a booking, a contact or a conversation from the agent's folder", () => {
    for (const path of agentModules) {
      expect(
        /from\(\s*["'`](bookings|contacts|whatsapp_conversations|whatsapp_messages|campaigns|campaign_recipients)["'`]\s*\)\s*\.(insert|update|upsert|delete)/.test(
          read(path),
        ),
      ).toBe(false);
    }
  });
});

describe("the door to the database", () => {
  test("only `admin-call.ts` makes the client, in the three modules that hold the tables", () => {
    const makesClient = (source: string) =>
      /insforge-admin|getAdminClient/.test(source);
    expect({
      prompts: makesClient(read(PROMPTS)),
      playground: makesClient(read(PLAYGROUND)),
      feedback: makesClient(read(FEEDBACK)),
      suggest: makesClient(read(SUGGEST)),
      apiKey: makesClient(read(API_KEY)),
      door: makesClient(read(CALL)),
      actions: makesClient(read(DOOR)),
      route: makesClient(read(ROUTE)),
      suggestRoute: makesClient(read(SUGGEST_ROUTE)),
    }).toEqual({
      prompts: false,
      playground: false,
      feedback: false,
      suggest: false,
      apiKey: false,
      door: true,
      actions: false,
      route: false,
      suggestRoute: false,
    });
    // Of everything else in the folder, only the tools' own reads (behind their
    // injected dependencies) reach for it.
    expect(
      agentModules.filter((path) => makesClient(read(path))).sort(),
    ).toEqual([CALL, TOOLS].sort());
  });

  test("the door asks for an administrator BEFORE it makes the client", () => {
    const door = read(CALL);
    const asks = door.indexOf("requireRole(accessToken, ADMIN_ROLES)");
    const client = door.indexOf("getAdminClient()");
    expect(asks).toBeGreaterThan(-1);
    expect(client).toBeGreaterThan(asks);
    expect(BROWSER_CLIENT.test(door)).toBe(false);
    expect(directive(door, "client")).toBe(false);
  });

  test("every call that reads or writes the tables goes through `asAdmin`, and the number of them is pinned", () => {
    const calls = (path: string) =>
      read(path).match(/\basAdmin\(/g)?.length ?? 0;
    // prompts: read, one version, save, publish, restore.
    expect(calls(PROMPTS)).toBe(5);
    // playground: start, new conversation, list, one session, and a turn's two
    // calls (the gate before the model, the save after it).
    expect(calls(PLAYGROUND)).toBe(6);
    // feedback: rate, list, one rating, the status.
    expect(calls(FEEDBACK)).toBe(4);
    // suggest: the gate before the model, the save after it. It names no table
    // itself: the corrections, the prompt and the spending are read and written
    // by the modules that own them, through the `call` it is handed.
    expect(calls(SUGGEST)).toBe(2);
    // the model's key: what the screen is told, and the save. The key itself
    // is read for a turn or a suggestion inside THEIR gates, through the
    // `call` they hand over, so no door is opened for it here.
    expect(calls(API_KEY)).toBe(2);
    for (const path of [PROMPTS, PLAYGROUND, FEEDBACK, SUGGEST, API_KEY]) {
      expect(/\basAdmin\(\s*accessToken\b/.test(read(path))).toBe(true);
    }
  });

  test("the model runs OUTSIDE the door: the playground's `runAgentTurn` is not inside an `asAdmin` callback", () => {
    const source = read(PLAYGROUND);
    const gate = source.indexOf('"begin a playground turn"');
    const model = source.indexOf("runAgentTurn({");
    const save = source.indexOf('"save a playground turn"');
    expect(gate).toBeGreaterThan(-1);
    expect(model).toBeGreaterThan(gate);
    expect(save).toBeGreaterThan(model);
    // The gate's callback ends before the model is asked: the next statement
    // after it is the check of its result, not the model.
    const between = source.slice(gate, model);
    expect(between).toContain("if (!gated.done)");
  });

  test("the suggestion's model runs OUTSIDE the door too, between its gate and its save", () => {
    const source = read(SUGGEST);
    const gate = source.indexOf('"begin a prompt suggestion"');
    const model = source.indexOf("model.complete({");
    const save = source.indexOf('"save the suggested draft"');
    expect(gate).toBeGreaterThan(-1);
    expect(model).toBeGreaterThan(gate);
    expect(save).toBeGreaterThan(model);
    expect(source.slice(gate, model)).toContain("if (!gated.done)");
    // And what it writes is a DRAFT, through the prompt module: it does not
    // publish, restore or save in place.
    expect(source).toContain("proposeDraft(");
    expect(
      /publishPromptCore|restorePromptCore|savePromptDraftCore|status:\s*["']published["']/.test(
        source,
      ),
    ).toBe(false);
    // Nor does it change what a correction says.
    expect(/setFeedbackStatusCore|rateAgentMessageCore/.test(source)).toBe(
      false,
    );
  });

  test("the spending of a call that is not a turn is written by ONE function, and only the suggestion calls it", () => {
    expect(all.filter((path) => /\brecordSpend\(/.test(read(path)))).toEqual(
      [PLAYGROUND, SUGGEST].sort(),
    );
    expect(
      all.filter((path) => /\bSPEND_ENTRY_HASH\b/.test(read(path))),
    ).toEqual([PLAYGROUND]);
  });

  test("the pure modules the screens import use nothing of Node and read no environment", () => {
    for (const path of SCREEN_PURE) {
      const source = read(path);
      expect({
        path,
        node: /from\s+["']node:/.test(source) || /\brequire\(/.test(source),
        env: /process\.env/.test(source),
      }).toEqual({ path, node: false, env: false });
    }
  });

  test("the pure modules the screens import reach no server-only module", () => {
    for (const path of SCREEN_PURE) {
      const reached = [...reach([path])];
      expect(reached).toContain(path);
      const server = reached.filter((reachedPath) => {
        const source = read(reachedPath);
        return (
          /from\s+["']@\/lib\/(insforge-admin|auth-guard)["']/.test(source) ||
          directive(source, "server")
        );
      });
      expect({ path, server }).toEqual({ path, server: [] });
    }
  });
});

describe("the browser", () => {
  test("nothing that runs in the browser touches an agent table, reads included", () => {
    expect(
      [...browser].filter((path) =>
        TABLES.some(
          (table) =>
            touches(table).test(read(path)) ||
            aliasedInDbModule(table, read(path)),
        ),
      ),
    ).toEqual([]);
  });

  test("nothing that runs in the browser calls a function of the database at all", () => {
    expect(
      [...browser].filter((path) => {
        const source = read(path);
        return RPC_CALL.test(source) || RPC_ALIAS.test(source);
      }),
    ).toEqual([]);
  });

  test("the server-only modules of the agent never reach it", () => {
    for (const path of [
      CALL,
      PROMPTS,
      PLAYGROUND,
      FEEDBACK,
      SUGGEST,
      SUGGEST_PROMPT,
      API_KEY,
      KEY_CIPHER,
      MODEL,
      TOOLS,
      `${DIR}loop.ts`,
    ]) {
      expect({ path, browser: browser.has(path) }).toEqual({
        path,
        browser: false,
      });
    }
  });

  test("the test support is never imported by the app", () => {
    for (const path of all) {
      if (SUPPORT.includes(path)) continue;
      for (const target of importsOf(path)) {
        expect({ path, imports: SUPPORT.includes(target) }).toEqual({
          path,
          imports: false,
        });
      }
    }
  });
});

describe("the model", () => {
  test("the Anthropic SDK is imported by `model.ts` and by nothing else", () => {
    const needle = ["@anthropic-ai", "sdk"].join("/");
    expect(all.filter((path) => read(path).includes(needle))).toEqual([MODEL]);
  });

  test("the loop is run by the playground only, and the model is made by the playground and the suggestion only (the routes and the actions go through their cores)", () => {
    expect(all.filter((path) => /\brunAgentTurn\(/.test(read(path)))).toEqual(
      [PLAYGROUND, `${DIR}loop.ts`].sort(),
    );
    expect(
      all.filter((path) => /\bcreateAnthropicModel\(/.test(read(path))),
    ).toEqual([PLAYGROUND, SUGGEST, MODEL].sort());
  });

  test("the suggestion asks the model once, for text: no loop, no tools", () => {
    const source = read(SUGGEST);
    expect(/runAgentTurn|createAgentTools|defaultToolDeps/.test(source)).toBe(
      false,
    );
    expect(source.match(/\.complete\(/g)).toHaveLength(1);
    expect(source).toContain("tools: []");
  });
});

describe("the actions", () => {
  const source = read(DOOR);
  const exported = [...source.matchAll(/^export\s+(.*)$/gm)].map((m) => m[1]!);
  const names = exported.map((line) => /^async function (\w+)/.exec(line)![1]!);

  test("it is a module of actions: it opens with 'use server' and exports async functions only", () => {
    expect(source.trimStart().startsWith('"use server"')).toBe(true);
    for (const line of exported) {
      expect(line).toMatch(/^async function \w+\(/);
    }
  });

  test("the actions are these seventeen, and none of them is named like a deletion", () => {
    expect(names).toEqual([
      "getAgentPrompt",
      "getAgentPromptVersion",
      "saveAgentPromptDraft",
      "publishAgentPrompt",
      "restoreAgentPrompt",
      "startAgentPlaygroundSession",
      "newAgentPlaygroundConversation",
      "listAgentPlaygroundSessions",
      "getAgentPlaygroundSession",
      "rateAgentMessage",
      "listAgentFeedback",
      "getAgentFeedback",
      "resolveAgentFeedback",
      "dismissAgentFeedback",
      "reopenAgentFeedback",
      "getAgentApiKeyStatus",
      "saveAgentApiKey",
    ]);
    expect(
      names.filter((name) => /delet|remov|destroy|drop/i.test(name)),
    ).toEqual([]);
  });

  test("a turn is NOT an action: the module does not run the model, and no action is named for one", () => {
    expect(names.filter((name) => /turn|run|send|ask/i.test(name))).toEqual([]);
    expect(/runTurnCore|runAgentTurn|createAnthropicModel/.test(source)).toBe(
      false,
    );
  });

  test("each action takes the token first and goes through its core", () => {
    const cores: Record<string, string> = {
      getAgentPrompt: "readPromptsCore(",
      getAgentPromptVersion: "getPromptVersionCore(",
      saveAgentPromptDraft: "savePromptDraftCore(",
      publishAgentPrompt: "publishPromptCore(",
      restoreAgentPrompt: "restorePromptCore(",
      startAgentPlaygroundSession: "startSessionCore(",
      newAgentPlaygroundConversation: "newConversationCore(",
      listAgentPlaygroundSessions: "listSessionsCore(",
      getAgentPlaygroundSession: "getSessionCore(",
      rateAgentMessage: "rateAgentMessageCore(",
      listAgentFeedback: "listFeedbackCore(",
      getAgentFeedback: "getFeedbackCore(",
      resolveAgentFeedback: "setFeedbackStatusCore(",
      dismissAgentFeedback: "setFeedbackStatusCore(",
      reopenAgentFeedback: "setFeedbackStatusCore(",
      getAgentApiKeyStatus: "agentApiKeyStatusCore(",
      saveAgentApiKey: "saveAgentApiKeyCore(",
    };
    expect(Object.keys(cores)).toEqual(names);
    for (const [action, core] of Object.entries(cores)) {
      const start = source.indexOf(`export async function ${action}(`);
      expect(start).toBeGreaterThan(-1);
      const body = source.slice(start, source.indexOf("\n}\n", start));
      expect(body).toContain("accessToken: string | null");
      expect(body).toContain(core);
      // Nothing of its own: no database, no auth, no environment.
      expect(
        /getAdminClient|requireRole|process\.env|\.from\(/.test(body),
      ).toBe(false);
    }
  });

  test("every action is exercised by a test that asks for `forbidden`", () => {
    const tests = ["prompts", "playground", "feedback", "api-key"]
      .map((name) => readFileSync(join(ROOT, DIR, `${name}.test.ts`), "utf8"))
      .join("\n");
    for (const name of names) {
      expect({
        name,
        tested: new RegExp(`actions\\.${name}\\b`).test(tests),
      }).toEqual({
        name,
        tested: true,
      });
    }
    expect(tests).toContain('error: "forbidden"');
  });
});

describe.each([
  ["the turn route", ROUTE, "runTurnCore("],
  ["the suggestion route", SUGGEST_ROUTE, "suggestChangeCore("],
])("%s", (_name, path, core) => {
  const source = read(path);

  test("it is a route and not a module of actions, and it exports POST and the duration and nothing else", () => {
    expect(directive(source, "server")).toBe(false);
    expect(directive(source, "client")).toBe(false);
    const exported = [
      ...source.matchAll(/^export\s+(?:async\s+)?(?:function|const)\s+(\w+)/gm),
    ].map((m) => m[1]);
    expect(exported).toEqual(["maxDuration", "POST"]);
    expect(source).toContain("export const maxDuration = 60;");
  });

  test("an administrator with a bearer token is asked for BEFORE the body is read, and answers are not cached", () => {
    const asks = source.indexOf("requireApiRole(request, ADMIN_ROLES)");
    const body = source.indexOf("request.text()");
    expect(asks).toBeGreaterThan(-1);
    expect(body).toBeGreaterThan(asks);
    expect(source).toContain('"Cache-Control": "no-store"');
    // Never through the cookie fallback: the token comes from the header.
    expect(source).toContain("getBearerToken(request)");
  });

  test("it reaches its work only through its core, and never makes the model or the client itself", () => {
    expect(source).toContain(core);
    expect(
      /getAdminClient|createAnthropicModel|runAgentTurn|\.from\(/.test(source),
    ).toBe(false);
    expect(browser.has(path)).toBe(false);
  });
});
