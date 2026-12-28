import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * Who writes the blog, read from the SOURCE (the app, the scripts, `i18n/`
 * and the files at the root of the repository; tests aside).
 *
 * Since phase 1 of the autonomous blog (docs/plans/2026-12-09-blog-autonomo-
 * chatgpt-plan.md) ONE server module writes it, `app/lib/blog/`, which the
 * panel's Server Actions (`app/actions/blog.ts`), the assistants' MCP tools
 * (`app/api/[transport]/tools/blog.ts`) and, from phase 2, the publishing
 * cron are thin doors onto. Each table has ONE writer in it:
 *
 *   blog_posts           posts.ts        (create, edit, delete)
 *   blog_categories      categories.ts   (create, edit, delete)
 *   blog_authors         NOTHING        (read only: its screen was taken out)
 *   blog_audit_events    audit.ts        (one line per call, append only)
 *   blog_post_revisions  NOTHING        (the database's trigger writes it)
 *   blog_slug_redirects  posts.ts        (kept and dropped with a rename; read by moved.ts for the public page)
 *
 * and `door.ts` is the only one of them that makes the database client, after
 * the role check. The browser writes none of them, and never touches the
 * three new tables at all (no policy: it could not read them, and should not
 * try). The automation setting is a row of `app_settings`, whose one writer
 * is `app/lib/settings/app-settings.ts` (`coupons-writes.test.ts` holds that).
 *
 * HOW A NEW WRITER GETS ADDED (the publishing cron of phase 2, the images of
 * phase 3): put the write in `app/lib/blog/`, through `asBlogCall` (so it is
 * role-checked, under a deadline, logged and signed for the history), and add
 * its path below on purpose.
 *
 * THIS IS A REMINDER, NOT THE BARRIER. Being text, it cannot see a table name
 * put together at run time. The barriers are the migrations:
 * `20261210_blog_phase1.sql` (the new tables: RLS on, no policy, the browser's
 * roles revoked) and `20261210_blog_close_browser_writes.sql` (the two old
 * tables: read policies only, writes revoked from `anon` and
 * `authenticated`). Neither is applied yet (their first lines say so).
 */

const ROOT = join(import.meta.dir, "..", "..", "..");
const SOURCE = /\.(tsx?|jsx?|mjs|cjs)$/;
const isSource = (name: string) =>
  SOURCE.test(name) &&
  !/\.test\.(tsx?|jsx?|mjs|cjs)$/.test(name) &&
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
const cache = new Map<string, string>();
const read = (path: string) => {
  if (!cache.has(path)) cache.set(path, readFileSync(join(ROOT, path), "utf8"));
  return cache.get(path)!;
};

const BLOG = "app/lib/blog";
const POSTS = `${BLOG}/posts.ts`;
const CATEGORIES = `${BLOG}/categories.ts`;
const AUTHORS = `${BLOG}/authors.ts`;
const AUDIT = `${BLOG}/audit.ts`;
const MOVED = `${BLOG}/moved.ts`;
const DOOR = `${BLOG}/door.ts`;
const AUTOMATION = `${BLOG}/automation.ts`;
const ACTIONS = "app/actions/blog.ts";
const MCP_TOOLS = "app/api/[transport]/tools/blog.ts";

/** Each table and the only modules that may write it. */
const WRITERS: Record<string, string[]> = {
  blog_posts: [POSTS],
  blog_categories: [CATEGORIES],
  blog_authors: [],
  blog_audit_events: [AUDIT],
  blog_post_revisions: [],
  blog_slug_redirects: [POSTS],
};
/** The new tables and every module that may name them in a query, reads included. */
const TOUCHERS: Record<string, string[]> = {
  blog_authors: [AUTHORS, POSTS],
  blog_audit_events: [AUDIT],
  blog_post_revisions: [],
  blog_slug_redirects: [POSTS, MOVED],
};
const TABLES = Object.keys(WRITERS);

const named = (table: string) => `["'\`]${table}["'\`]`;
/** `from(table)` that does not go straight on to `.select(`: a write, or a builder kept for one. */
const notARead = (table: string) =>
  new RegExp(`from\\(\\s*${named(table)}\\s*\\)(?!\\s*\\.select\\()`);
/** Any query of the table. */
const touches = (table: string) =>
  new RegExp(`from\\(\\s*${named(table)}\\s*\\)`);
/** The table's name given to a variable, a property or a default. */
const aliased = (table: string) =>
  new RegExp(
    `(?<![=!<>])=\\s*${named(table)}|[\\w$\\]?]\\s*:\\s*${named(table)}`,
  );
/** The client the browser holds (the public key, or a user's session). */
const BROWSER_CLIENT = /from\s+["']@\/?lib\/insforge(-public)?["']/;
const isBrowser = (path: string) => {
  const source = read(path);
  return /^\s*["']use client["']/m.test(source) || BROWSER_CLIENT.test(source);
};

describe("who writes the blog", () => {
  test("the scan reads the app, the scripts and the root, and finds the module", () => {
    expect(all).toContain("proxy.ts");
    for (const path of [
      POSTS,
      CATEGORIES,
      AUTHORS,
      AUDIT,
      DOOR,
      ACTIONS,
      MCP_TOOLS,
    ]) {
      expect(all).toContain(path);
    }
    expect(all.some((path) => path.includes(".test."))).toBe(false);
    expect(all.length).toBeGreaterThan(500);
  });

  test.each(TABLES)(
    "%s is written by its one module and by nothing else",
    (table) => {
      expect(all.filter((path) => notARead(table).test(read(path)))).toEqual(
        WRITERS[table]!,
      );
    },
  );

  test.each(Object.keys(TOUCHERS))(
    "%s is named in a query only by the modules that need it",
    (table) => {
      expect(
        all.filter((path) => touches(table).test(read(path))).sort(),
      ).toEqual([...TOUCHERS[table]!].sort());
    },
  );

  test("no table of the blog goes under another name", () => {
    expect(
      all.filter((path) =>
        TABLES.some((table) => aliased(table).test(read(path))),
      ),
    ).toEqual([]);
    // The check itself.
    expect(aliased("blog_posts").test('const T = "blog_posts";')).toBe(true);
    expect(aliased("blog_posts").test("{ table: 'blog_posts' }")).toBe(true);
    expect(aliased("blog_posts").test('if (table !== "blog_posts") {')).toBe(
      false,
    );
    expect(notARead("blog_posts").test('db.from("blog_posts").update(x)')).toBe(
      true,
    );
    expect(
      notARead("blog_posts").test('db\n  .from("blog_posts")\n  .select("id")'),
    ).toBe(false);
  });

  test("nothing that runs in the browser, or holds its client, writes the blog; and it never names the three new tables", () => {
    const browser = all.filter(isBrowser);
    expect(browser.length).toBeGreaterThan(50);
    // The panel's screens are on the browser's side, and their doors are not.
    expect(browser).toContain("app/(dashboard)/dashboard/blog/[id]/page.tsx");
    expect(browser).toContain("app/(dashboard)/dashboard/blog/new/page.tsx");
    expect(browser).toContain(
      "app/(dashboard)/dashboard/blog/categories/page.tsx",
    );
    expect(browser).not.toContain(ACTIONS);
    expect(
      browser.filter((path) =>
        TABLES.some((table) => notARead(table).test(read(path))),
      ),
    ).toEqual([]);
    expect(
      browser.filter((path) =>
        Object.keys(TOUCHERS).some((table) => touches(table).test(read(path))),
      ),
    ).toEqual([]);
  });

  test("the panel's screens write through the Server Actions", () => {
    const edit = read("app/(dashboard)/dashboard/blog/[id]/page.tsx");
    const create = read("app/(dashboard)/dashboard/blog/new/page.tsx");
    const categories = read(
      "app/(dashboard)/dashboard/blog/categories/page.tsx",
    );
    expect({
      edit: /updateBlogPost\(getAccessToken\(\), id, patch\)/.test(edit),
      remove: /deleteBlogPost\(getAccessToken\(\), id\)/.test(edit),
      create:
        /createBlogPost\(\s*getAccessToken\(\),\s*createPayload\(state\),?\s*\)/.test(
          create,
        ),
      categoryCreate: /createBlogCategory\(getAccessToken\(\), payload\)/.test(
        categories,
      ),
      categoryUpdate:
        /updateBlogCategory\(getAccessToken\(\), editing\.id, payload\)/.test(
          categories,
        ),
      categoryDelete: /deleteBlogCategory\(getAccessToken\(\), id\)/.test(
        categories,
      ),
    }).toEqual({
      edit: true,
      remove: true,
      create: true,
      categoryCreate: true,
      categoryUpdate: true,
      categoryDelete: true,
    });
    // The old public action that let any session purge the blog's cache in a loop is gone.
    expect(all).not.toContain("app/actions/revalidate-blog.ts");
  });
});

describe("the module's door", () => {
  const MODULES = [POSTS, CATEGORIES, AUTHORS, AUTOMATION];

  test("only the door makes the database client; the writers reach it through the call", () => {
    // A type of it is fine (`audit.ts` names the client's type); a value is not.
    const importsClient =
      /^import\s+(?!type\b)[^;]*from\s+"@\/lib\/insforge-admin"/m;
    for (const path of [...MODULES, AUDIT]) {
      expect({
        path,
        client: /getAdminClient\(/.test(read(path)),
        imports: importsClient.test(read(path)),
      }).toEqual({ path, client: false, imports: false });
    }
    expect(read(DOOR)).toContain("getAdminClient().database");
  });

  test("the door asks who is calling BEFORE it makes the client, and logs only after the role check", () => {
    const source = read(DOOR);
    const who = source.indexOf(
      "actor = await actorOf(caller, spec.roles, within)",
    );
    const client = source.indexOf("db = getAdminClient().database");
    const log = source.indexOf("await writeAuditLine(");
    expect(who).toBeGreaterThan(-1);
    expect(client).toBeGreaterThan(who);
    expect(log).toBeGreaterThan(client);
    expect(source).toContain(
      'if (!actor) return { reply: { ok: false, error: "forbidden" }, wrote };',
    );
    expect(source).toContain("requireRole(caller.accessToken, roles)");
  });

  test("every core goes through the door, with the roles of its kind", () => {
    for (const path of MODULES) {
      expect({ path, door: read(path).includes("asBlogCall") }).toEqual({
        path,
        door: true,
      });
    }
    expect(read(POSTS).match(/roles: BLOG_EDITOR_ROLES/g)).toHaveLength(3);
    expect(read(CATEGORIES).match(/roles: BLOG_EDITOR_ROLES/g)).toHaveLength(3);
    // The bylines are only read.
    expect(read(AUTHORS).match(/roles: BLOG_EDITOR_ROLES/g)).toHaveLength(1);
    expect(read(AUTOMATION).match(/roles: BLOG_ADMIN_ROLES/g)).toHaveLength(2);
  });

  test("every write of a post, and the deletion of a category, is signed for the history trigger", () => {
    const posts = read(POSTS);
    expect(posts.match(/call\.signed\(/g)).toHaveLength(3);
    expect(read(CATEGORIES).match(/call\.signed\(/g)).toHaveLength(1);
    // The headers the door sends are the ones the trigger reads.
    const migration = readFileSync(
      join(ROOT, "insforge", "migrations", "20261210_blog_phase1.sql"),
      "utf8",
    );
    for (const header of ["x-blog-actor", "x-blog-channel"]) {
      expect(read(DOOR)).toContain(`"${header}"`);
      expect(migration).toContain(`'${header}'`);
    }
  });

  test("nothing of the blog calls a function of the database", () => {
    for (const path of all.filter(
      (p) => p.startsWith(BLOG) || p === ACTIONS || p === MCP_TOOLS,
    )) {
      expect({ path, rpc: /\.rpc\b/.test(read(path)) }).toEqual({
        path,
        rpc: false,
      });
    }
  });
});

describe("the doors onto it", () => {
  test("the actions module opens with 'use server' and exports async functions only, each through a core", () => {
    const source = read(ACTIONS);
    expect(/^"use server";/.test(source)).toBe(true);
    const exports = source.match(/^export\b.*$/gm) ?? [];
    expect(exports.length).toBe(6);
    for (const line of exports)
      expect(line).toMatch(/^export async function \w+\(/);
    expect(source).not.toMatch(
      /export\s+(type|interface|const|let|\{|\*|default)/,
    );
    // It names no table and makes no client: the module does.
    expect(source).not.toMatch(/from\(/);
    expect(source).not.toContain("getAdminClient");
    // The channel is decided here, never sent by the browser.
    expect(source).toContain('({ channel: "panel", accessToken }) as const');
  });

  test("the MCP tools write only through the module, as the assistant's channel", () => {
    const source = read(MCP_TOOLS);
    for (const table of TABLES)
      expect(notARead(table).test(source)).toBe(false);
    expect(source).toContain('channel: "mcp"');
    for (const core of [
      "createPostCore",
      "updatePostCore",
      "createCategoryCore",
      "updateCategoryCore",
    ]) {
      expect({
        core,
        throughTheAssistant: new RegExp(
          `${core}\\(\\s*assistant\\(auth\\)`,
        ).test(source),
      }).toEqual({ core, throughTheAssistant: true });
    }
    // No tool of an assistant deletes, publishes or changes the automation.
    expect(source).not.toMatch(
      /delete(Post|Category)Core|saveBlogAutomationCore/,
    );
  });

  test("what the panel bundles of the module is pure: the schemas, the automation rules, the error words", () => {
    for (const path of [
      `${BLOG}/schema.ts`,
      `${BLOG}/automation-rules.ts`,
      "app/(dashboard)/dashboard/blog/_lib/blog-errors.ts",
    ]) {
      const imports = [
        ...read(path).matchAll(
          /^import\s+(type\s+)?[\s\S]*?from\s+"([^"]+)";/gm,
        ),
      ]
        .filter((m) => !m[1])
        .map((m) => m[2]);
      for (const spec of imports) expect(["zod"]).toContain(spec);
    }
  });
});
