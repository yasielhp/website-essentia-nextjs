import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

/**
 * The blog's two migrations of phase 1, applied as they are to a Postgres in
 * memory: `20261210_blog_phase1.sql` (additive, before the deploy) and
 * `20261210_blog_close_browser_writes.sql` (after it), each twice (both can
 * be run again).
 *
 * The live tables are not in this repository's migrations (they were made on
 * Insforge), so the database is first given STAND-INS shaped like them: the
 * columns the code reads and writes, the foreign keys (`category_id` SET NULL,
 * `author_id` to `profiles`), the `updated_at` trigger, and the policies of
 * the rehearsal's copy of the live schema ("public read published posts",
 * "admin full posts", "public read categories") plus a write policy for the
 * team on the categories (the categories screen wrote them from the browser,
 * so the live database has one under some name). The roles are the live
 * ones' stand-ins: `anon` and `authenticated` hold SELECT, INSERT, UPDATE and
 * DELETE on every table (the schema's default privileges), `service_role`
 * BYPASSRLS and only what is granted. `auth.uid()` and `get_user_role` read
 * `request.jwt.claims` as Supabase's do, and the headers PostgREST hands a
 * request are `request.headers`.
 *
 * What cannot be shown here: the live database's own state (neither file is
 * applied), PostgREST really setting `request.headers` and Kong passing the
 * two headers through, and two transactions racing for one version number
 * (PGlite is a single session; the unique key is what decides).
 */
const DIR = join(import.meta.dir, "..", "..", "..", "insforge", "migrations");
const ADDITIVE_FILE = "20261210_blog_phase1.sql";
const CLOSING_FILE = "20261210_blog_close_browser_writes.sql";
const additive = readFileSync(join(DIR, ADDITIVE_FILE), "utf8");
const closing = readFileSync(join(DIR, CLOSING_FILE), "utf8");

/** The file as a client would send it: no comment line and no BEGIN/COMMIT. */
const sent = (source: string) =>
  source
    .split("\n")
    .filter((line) => !line.startsWith("--") && !/^(BEGIN|COMMIT);$/.test(line))
    .join("\n");

const ADMIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const STAFF = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CLIENT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const ACTOR = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const STAND_INS = `
  CREATE ROLE anon NOLOGIN;
  CREATE ROLE authenticated NOLOGIN;
  CREATE ROLE service_role NOLOGIN BYPASSRLS;
  CREATE ROLE app_owner NOLOGIN;
  GRANT ALL ON SCHEMA public TO app_owner;
  GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO anon, authenticated;
  -- The VPS's default privileges give service_role EVERYTHING on a new table
  -- (seen 2026-12-10: the first apply left it UPDATE and DELETE on the
  -- append-only history and log), so the migration must REVOKE before it
  -- GRANTs. Imitated here so the privilege test below sees it.
  ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA public
    GRANT ALL ON TABLES TO service_role;
  CREATE SCHEMA auth;
  GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role, app_owner;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
    SELECT nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid
  $$;
  SET ROLE app_owner;
  CREATE TABLE public.profiles (id uuid PRIMARY KEY, role text, full_name text);
  CREATE FUNCTION public.get_user_role(user_id uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
    SELECT role FROM profiles WHERE id = user_id AND id = auth.uid();
  $$;
  REVOKE EXECUTE ON FUNCTION public.get_user_role(uuid) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.get_user_role(uuid) TO authenticated;
  CREATE TABLE public.blog_categories (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL,
    name_es text,
    slug text NOT NULL UNIQUE,
    slug_es text,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE public.blog_posts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title text NOT NULL,
    title_es text,
    slug text NOT NULL UNIQUE,
    slug_es text,
    excerpt text,
    excerpt_es text,
    content text,
    content_es text,
    cover_image_url text,
    seo_og_image_url text,
    seo_title text,
    seo_description text,
    seo_title_es text,
    seo_description_es text,
    category_id uuid REFERENCES public.blog_categories(id) ON DELETE SET NULL,
    author_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    status text NOT NULL DEFAULT 'draft',
    published_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE FUNCTION public.update_blog_posts_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN NEW.updated_at := clock_timestamp(); RETURN NEW; END
  $$;
  CREATE TRIGGER blog_posts_updated_at BEFORE UPDATE ON public.blog_posts
    FOR EACH ROW EXECUTE FUNCTION public.update_blog_posts_updated_at();
  ALTER TABLE public.blog_posts ENABLE ROW LEVEL SECURITY;
  CREATE POLICY "public read published posts" ON public.blog_posts FOR SELECT TO public
    USING (status = 'published'::text);
  CREATE POLICY "admin full posts" ON public.blog_posts FOR ALL TO public
    USING (EXISTS (SELECT 1 FROM profiles WHERE profiles.id = auth.uid()
                   AND profiles.role = ANY (ARRAY['admin'::text, 'staff'::text])));
  ALTER TABLE public.blog_categories ENABLE ROW LEVEL SECURITY;
  CREATE POLICY "public read categories" ON public.blog_categories FOR SELECT TO public
    USING (true);
  CREATE POLICY "team writes categories" ON public.blog_categories FOR ALL TO authenticated
    USING (EXISTS (SELECT 1 FROM profiles WHERE profiles.id = auth.uid()
                   AND profiles.role = ANY (ARRAY['admin'::text, 'staff'::text])))
    WITH CHECK (EXISTS (SELECT 1 FROM profiles WHERE profiles.id = auth.uid()
                   AND profiles.role = ANY (ARRAY['admin'::text, 'staff'::text])));
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.blog_posts, public.blog_categories TO service_role;
  INSERT INTO public.profiles (id, role, full_name) VALUES
    ('${ADMIN}', 'admin', 'Ana'), ('${STAFF}', 'staff', 'Bea'),
    ('${CLIENT}', 'member', 'Carla'), ('${ACTOR}', 'admin', 'Dora');
  INSERT INTO public.blog_categories (id, name, name_es, slug, slug_es) VALUES
    ('11111111-1111-4111-8111-111111111111', 'Longevity', 'Longevidad', 'longevity', 'longevidad');
  INSERT INTO public.blog_posts (id, title, slug, status, published_at, category_id) VALUES
    ('22222222-2222-4222-8222-222222222222', 'Already here', 'already-here', 'published', now(),
     '11111111-1111-4111-8111-111111111111');
`;

const CATEGORY = "11111111-1111-4111-8111-111111111111";
const EXISTING = "22222222-2222-4222-8222-222222222222";

async function newDatabase(): Promise<PGlite> {
  const fresh = new PGlite();
  await fresh.exec(STAND_INS);
  return fresh;
}

type Who =
  | { role: "owner" }
  | { role: "anon" }
  | { role: "authenticated"; sub: string; headers?: Record<string, string> }
  | { role: "service_role"; headers?: Record<string, string> };

let db: PGlite;

/** Runs as one of the roles, with the claims and headers PostgREST would set, and always comes back. */
async function as<T>(
  who: Who,
  run: () => Promise<T>,
  on: PGlite = db,
): Promise<T> {
  const claims =
    who.role === "owner"
      ? ""
      : JSON.stringify({
          role: who.role,
          ...("sub" in who ? { sub: who.sub } : {}),
        });
  const headers =
    "headers" in who && who.headers ? JSON.stringify(who.headers) : "";
  await on.query(`SELECT set_config('request.jwt.claims', $1, false)`, [
    claims,
  ]);
  await on.query(`SELECT set_config('request.headers', $1, false)`, [headers]);
  await on.exec(
    `RESET ROLE; SET ROLE ${who.role === "owner" ? "app_owner" : who.role}`,
  );
  try {
    return await run();
  } finally {
    await on.exec("RESET ROLE; SET ROLE app_owner");
    await on.query(`SELECT set_config('request.jwt.claims', '', false)`);
    await on.query(`SELECT set_config('request.headers', '', false)`);
  }
}

async function q<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
  on: PGlite = db,
): Promise<T[]> {
  return (await on.query<T>(sql, params)).rows;
}

async function sqlstate(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return "none";
  } catch (error) {
    return (error as { code?: string }).code ?? "no code";
  }
}

type Revision = {
  version: number;
  action: string;
  channel: string;
  actor_id: string | null;
  snapshot: Record<string, unknown>;
};

const revisions = (postId: string, on: PGlite = db) =>
  q<Revision>(
    `SELECT version, action, channel, actor_id, snapshot FROM blog_post_revisions
     WHERE post_id = $1 ORDER BY version`,
    [postId],
    on,
  );

let serial = 0;
const newPost = async (who: Who, over: Record<string, unknown> = {}) => {
  serial += 1;
  const row = {
    title: `Post ${serial}`,
    slug: `post-${serial}`,
    status: "draft",
    ...over,
  };
  const [made] = await as(who, () =>
    q<{ id: string }>(
      `INSERT INTO blog_posts (title, slug, status) VALUES ($1, $2, $3) RETURNING id`,
      [row.title, row.slug, row.status],
    ),
  );
  return made!.id;
};

beforeAll(async () => {
  db = await newDatabase();
  await db.exec(sent(additive));
  await db.exec(sent(additive));
}, 60_000);

afterAll(async () => {
  await db.close();
});

describe("the files", () => {
  test("say on their first line whether they are applied, and when", () => {
    expect(additive.split("\n")[0]).toMatch(
      /^-- APPLIED to the VPS on 2026-12-10 .* Additive: applied BEFORE the deploy/,
    );
    expect(closing.split("\n")[0]).toMatch(
      /^-- APPLIED to the VPS on 2026-12-10 .*AFTER `blog\/fase-1` was deployed/,
    );
  });

  test("what is sent does not open with a comment, and each has its own transaction", () => {
    for (const source of [additive, closing]) {
      expect(sent(source).trimStart().startsWith("--")).toBe(false);
      expect(/^BEGIN;$/m.test(source) && /^COMMIT;$/m.test(source)).toBe(true);
    }
  });

  test("the one function is SECURITY DEFINER, pins its search_path and loses EXECUTE for the browser's roles in the same file", () => {
    const text = sent(additive);
    expect(text.match(/CREATE OR REPLACE FUNCTION/g)).toHaveLength(1);
    expect(text).toMatch(
      /FUNCTION public\.blog_posts_write_revision\(\)[\s\S]*SECURITY DEFINER\s+SET search_path = public, pg_temp/,
    );
    expect(text).toContain(
      "REVOKE EXECUTE ON FUNCTION public.blog_posts_write_revision() FROM PUBLIC, anon, authenticated;",
    );
    // The closing file creates no function at all.
    expect(sent(closing)).not.toMatch(/CREATE\s+(OR\s+REPLACE\s+)?FUNCTION/i);
  });

  test("every policy of the closing file reads, and the team's calls get_user_role with the caller", () => {
    const policies = [...sent(closing).matchAll(/CREATE POLICY[\s\S]*?;/g)].map(
      (m) => m[0],
    );
    expect(policies).toHaveLength(3);
    for (const policy of policies) {
      expect(policy).toMatch(/\bFOR SELECT\b/);
    }
    const team = policies.filter((p) => p.includes("get_user_role"));
    expect(team).toHaveLength(1);
    expect(team[0]).toMatch(/\bTO authenticated\b/);
    expect(team[0]).toContain("get_user_role(auth.uid())");
  });

  test("the additive file's rollback, run, takes everything it added away", async () => {
    const other = await newDatabase();
    try {
      await other.exec(sent(additive));
      const rollback = additive
        .split("\n")
        .filter((line) => /^--\s+(DROP|ALTER TABLE)\b/.test(line))
        .map((line) => line.replace(/^--\s+/, ""))
        .join("\n");
      expect(rollback.split("\n").length).toBeGreaterThanOrEqual(10);
      await other.exec(rollback);
      expect(
        await q(
          `SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace
           AND relname IN ('blog_authors', 'blog_post_revisions', 'blog_audit_events')`,
          [],
          other,
        ),
      ).toEqual([]);
      expect(
        await q(
          `SELECT column_name FROM information_schema.columns
           WHERE table_name = 'blog_posts'
             AND column_name IN ('author_ref', 'request_id', 'cover_alt', 'cover_alt_es')`,
          [],
          other,
        ),
      ).toEqual([]);
      expect(
        await q(
          `SELECT proname FROM pg_proc WHERE proname = 'blog_posts_write_revision'`,
          [],
          other,
        ),
      ).toEqual([]);
    } finally {
      await other.close();
    }
  });

  test("the closing file's rollback, run, gives the team its browser writes back", async () => {
    const other = await newDatabase();
    try {
      await other.exec(sent(additive));
      await other.exec(sent(closing));
      const rollback = closing
        .split("\n")
        .filter((line) =>
          /^--\s+(DROP POLICY|CREATE POLICY|GRANT)\b/.test(line),
        )
        .map((line) => line.replace(/^--\s+/, ""))
        .join("\n");
      await other.exec(rollback);
      const id = await as(
        { role: "authenticated", sub: STAFF },
        async () =>
          (
            await q<{ id: string }>(
              `INSERT INTO blog_posts (title, slug) VALUES ('back', 'back-again') RETURNING id`,
              [],
              other,
            )
          )[0]!.id,
        other,
      );
      expect(id).toBeTruthy();
    } finally {
      await other.close();
    }
  });
});

describe("blog_posts gains its new columns, and the code of today is not broken", () => {
  test("the four columns exist, NULL for the post that was there", async () => {
    expect(
      await q(
        `SELECT author_ref, request_id, cover_alt, cover_alt_es FROM blog_posts WHERE id = $1`,
        [EXISTING],
      ),
    ).toEqual([
      {
        author_ref: null,
        request_id: null,
        cover_alt: null,
        cover_alt_es: null,
      },
    ]);
  });

  test("a request id is used once, has its shape, and NULLs do not clash", async () => {
    await newPost({ role: "owner" });
    await newPost({ role: "owner" });
    await q(
      `UPDATE blog_posts SET request_id = 'gpt-run-0001' WHERE slug = $1`,
      [`post-${serial}`],
    );
    expect(
      await sqlstate(() =>
        q(`UPDATE blog_posts SET request_id = 'gpt-run-0001' WHERE slug = $1`, [
          `post-${serial - 1}`,
        ]),
      ),
    ).toBe("23505");
    expect(
      await sqlstate(() =>
        q(`UPDATE blog_posts SET request_id = 'short' WHERE slug = $1`, [
          `post-${serial - 1}`,
        ]),
      ),
    ).toBe("23514");
    expect(
      await sqlstate(() =>
        q(
          `UPDATE blog_posts SET request_id = 'has space in it' WHERE slug = $1`,
          [`post-${serial - 1}`],
        ),
      ),
    ).toBe("23514");
  });

  test("the alternative texts are at most 300 characters", async () => {
    const id = await newPost({ role: "owner" });
    expect(
      await sqlstate(() =>
        q(`UPDATE blog_posts SET cover_alt = $2 WHERE id = $1`, [
          id,
          "a".repeat(300),
        ]),
      ),
    ).toBe("none");
    expect(
      await sqlstate(() =>
        q(`UPDATE blog_posts SET cover_alt_es = $2 WHERE id = $1`, [
          id,
          "a".repeat(301),
        ]),
      ),
    ).toBe("23514");
  });

  test("the browser's own writes of the team still work after the additive file (the code in production)", async () => {
    const id = await newPost({ role: "authenticated", sub: STAFF });
    await as({ role: "authenticated", sub: STAFF }, () =>
      q(
        `UPDATE blog_posts SET title = 'Edited from the browser' WHERE id = $1`,
        [id],
      ),
    );
    await as({ role: "authenticated", sub: ADMIN }, () =>
      q(`DELETE FROM blog_posts WHERE id = $1`, [id]),
    );
    const history = await revisions(id);
    expect(history.map((r) => [r.action, r.channel, r.actor_id])).toEqual([
      ["insert", "browser", STAFF],
      ["update", "browser", STAFF],
      ["delete", "browser", ADMIN],
    ]);
  });

  test("a byline must exist, and an author a post carries cannot be deleted from under it", async () => {
    const [author] = await q<{ id: string }>(
      `INSERT INTO blog_authors (name, slug) VALUES ('Dra. Ana', 'dra-ana') RETURNING id`,
    );
    const id = await newPost({ role: "owner" });
    expect(
      await sqlstate(() =>
        q(`UPDATE blog_posts SET author_ref = $2 WHERE id = $1`, [
          id,
          "99999999-9999-4999-8999-999999999999",
        ]),
      ),
    ).toBe("23503");
    await q(`UPDATE blog_posts SET author_ref = $2 WHERE id = $1`, [
      id,
      author!.id,
    ]);
    // ON DELETE RESTRICT answers `restrict_violation`, not 23503.
    expect(
      await sqlstate(() =>
        q(`DELETE FROM blog_authors WHERE id = $1`, [author!.id]),
      ),
    ).toBe("23001");
  });
});

describe("the history trigger", () => {
  test("every post that existed got a baseline copy, once, however often the file runs", async () => {
    const history = await revisions(EXISTING);
    expect(history.length).toBeGreaterThanOrEqual(1);
    expect(history[0]).toMatchObject({
      version: 1,
      action: "baseline",
      channel: "database",
      actor_id: null,
    });
    expect(history[0]!.snapshot.slug).toBe("already-here");
    expect(
      (
        await q(
          `SELECT count(*)::int AS n FROM blog_post_revisions WHERE post_id = $1 AND action = 'baseline'`,
          [EXISTING],
        )
      )[0],
    ).toEqual({ n: 1 });
  });

  test("the server module's writes are signed: who and which channel, from the headers, believed only from the service key", async () => {
    const signed = {
      role: "service_role" as const,
      headers: { "x-blog-actor": ACTOR, "x-blog-channel": "panel" },
    };
    const id = await newPost(signed);
    await as(
      {
        role: "service_role",
        headers: { "x-blog-actor": ACTOR, "x-blog-channel": "mcp" },
      },
      () =>
        q(`UPDATE blog_posts SET title = 'By an assistant' WHERE id = $1`, [
          id,
        ]),
    );
    // The service key without the headers: a write by the server, nobody named.
    await as({ role: "service_role" }, () =>
      q(`UPDATE blog_posts SET title = 'Unsigned' WHERE id = $1`, [id]),
    );
    // A browser that sends the headers is not believed: its own token says who.
    await as(
      {
        role: "authenticated",
        sub: STAFF,
        headers: { "x-blog-actor": ACTOR, "x-blog-channel": "cron" },
      },
      () => q(`UPDATE blog_posts SET title = 'Spoofed' WHERE id = $1`, [id]),
    );
    // A channel that is not one of the three, and an actor that is not a uuid.
    await as(
      {
        role: "service_role",
        headers: { "x-blog-actor": "Ana", "x-blog-channel": "whatever" },
      },
      () =>
        q(`UPDATE blog_posts SET title = 'Odd headers' WHERE id = $1`, [id]),
    );
    // A person at the database (psql): nobody, `database`.
    await q(`UPDATE blog_posts SET title = 'By hand' WHERE id = $1`, [id]);

    const history = await revisions(id);
    expect(
      history.map((r) => [r.version, r.action, r.channel, r.actor_id]),
    ).toEqual([
      [1, "insert", "panel", ACTOR],
      [2, "update", "mcp", ACTOR],
      [3, "update", "service", null],
      [4, "update", "browser", STAFF],
      [5, "update", "service", null],
      [6, "update", "database", null],
    ]);
    // Each copy is the post as it was after that change, whole.
    expect(history[1]!.snapshot.title).toBe("By an assistant");
    expect(Object.keys(history[0]!.snapshot)).toEqual(
      expect.arrayContaining([
        "id",
        "title",
        "slug",
        "content",
        "status",
        "author_ref",
        "cover_alt",
        "request_id",
        "updated_at",
      ]),
    );
    // No header is stored.
    expect(JSON.stringify(history)).not.toContain("x-blog");
  });

  test("an update that changes nothing but the time is not a version", async () => {
    const id = await newPost({ role: "owner" });
    await q(`UPDATE blog_posts SET title = title WHERE id = $1`, [id]);
    await q(`UPDATE blog_posts SET updated_at = now() WHERE id = $1`, [id]);
    expect((await revisions(id)).map((r) => r.action)).toEqual(["insert"]);
  });

  test("a deleted post keeps its history, the last copy being the post as it was", async () => {
    const id = await newPost({ role: "owner" }, { title: "To go" });
    await as(
      {
        role: "service_role",
        headers: { "x-blog-actor": ACTOR, "x-blog-channel": "panel" },
      },
      () => q(`DELETE FROM blog_posts WHERE id = $1`, [id]),
    );
    const history = await revisions(id);
    expect(history.map((r) => r.action)).toEqual(["insert", "delete"]);
    expect(history[1]).toMatchObject({ channel: "panel", actor_id: ACTOR });
    expect(history[1]!.snapshot.title).toBe("To go");
  });

  test("a category deleted from under its posts is a change of each post, signed by whoever deleted it", async () => {
    const [category] = await q<{ id: string }>(
      `INSERT INTO blog_categories (name, slug) VALUES ('Gone', 'gone') RETURNING id`,
    );
    const id = await newPost({ role: "owner" });
    await q(`UPDATE blog_posts SET category_id = $2 WHERE id = $1`, [
      id,
      category!.id,
    ]);
    await as(
      {
        role: "service_role",
        headers: { "x-blog-actor": ACTOR, "x-blog-channel": "panel" },
      },
      () => q(`DELETE FROM blog_categories WHERE id = $1`, [category!.id]),
    );
    const history = await revisions(id);
    expect(history.at(-1)).toMatchObject({
      action: "update",
      channel: "panel",
      actor_id: ACTOR,
    });
    expect(history.at(-1)!.snapshot.category_id).toBeNull();
  });

  test("the function cannot be executed by the browser's roles, and the trigger fires all the same", async () => {
    const rows = await q<{ role: string; can: boolean }>(
      `SELECT r AS role, has_function_privilege(r, 'public.blog_posts_write_revision()', 'EXECUTE') AS can
       FROM unnest(ARRAY['anon', 'authenticated']) AS r ORDER BY 1`,
    );
    expect(rows).toEqual([
      { role: "anon", can: false },
      { role: "authenticated", can: false },
    ]);
    const [fn] = await q<{ prosecdef: boolean; proconfig: string[] }>(
      `SELECT prosecdef, proconfig FROM pg_proc WHERE proname = 'blog_posts_write_revision'`,
    );
    expect(fn).toEqual({
      prosecdef: true,
      proconfig: ["search_path=public, pg_temp"],
    });
  });
});

describe("row level security and the roles' privileges of the new tables", () => {
  const NEW_TABLES = [
    "blog_audit_events",
    "blog_authors",
    "blog_post_revisions",
  ];

  test("RLS is on in the three and none has a policy", async () => {
    const rls = await q<{ relname: string; relrowsecurity: boolean }>(
      `SELECT relname, relrowsecurity FROM pg_class
       WHERE relnamespace = 'public'::regnamespace AND relname = ANY($1) ORDER BY 1`,
      [NEW_TABLES],
    );
    expect(rls.map((r) => r.relname)).toEqual(NEW_TABLES);
    expect(rls.every((r) => r.relrowsecurity)).toBe(true);
    expect(
      await q(`SELECT policyname FROM pg_policies WHERE tablename = ANY($1)`, [
        NEW_TABLES,
      ]),
    ).toEqual([]);
  });

  test("each role holds exactly what the file says", async () => {
    const rows = await q<{
      relname: string;
      role: string;
      s: boolean;
      i: boolean;
      u: boolean;
      d: boolean;
    }>(
      `SELECT t AS relname, r AS role,
              has_table_privilege(r, 'public.' || t, 'SELECT') AS s,
              has_table_privilege(r, 'public.' || t, 'INSERT') AS i,
              has_table_privilege(r, 'public.' || t, 'UPDATE') AS u,
              has_table_privilege(r, 'public.' || t, 'DELETE') AS d
       FROM unnest($1::text[]) AS t, unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r
       ORDER BY 1, 2`,
      [NEW_TABLES],
    );
    const flags = (row: (typeof rows)[number]) =>
      [row.s, row.i, row.u, row.d].map((v) => (v ? "y" : "n")).join("");
    expect(
      Object.fromEntries(
        rows.map((row) => [`${row.relname}/${row.role}`, flags(row)]),
      ),
    ).toEqual({
      // The audit: append only for the server.
      "blog_audit_events/anon": "nnnn",
      "blog_audit_events/authenticated": "nnnn",
      "blog_audit_events/service_role": "yynn",
      // The bylines: SELECT stays granted (RLS with no policy returns nothing).
      "blog_authors/anon": "ynnn",
      "blog_authors/authenticated": "ynnn",
      "blog_authors/service_role": "yyyn",
      // The history: only the trigger writes it.
      "blog_post_revisions/anon": "nnnn",
      "blog_post_revisions/authenticated": "nnnn",
      "blog_post_revisions/service_role": "ynnn",
    });
  });

  test("with rows in all three, a browser role reads none and writes none", async () => {
    await q(
      `INSERT INTO blog_authors (name, slug) VALUES ('Visible solo al servidor', 'solo-servidor')`,
    );
    await q(
      `INSERT INTO blog_audit_events (channel, action, target_type, result) VALUES ('panel', 'create_post', 'post', 'ok')`,
    );
    for (const role of ["anon", "authenticated"] as const) {
      const who: Who = role === "anon" ? { role } : { role, sub: ADMIN };
      expect(await as(who, () => q(`SELECT * FROM blog_authors`))).toEqual([]);
      for (const table of ["blog_audit_events", "blog_post_revisions"]) {
        expect(
          await sqlstate(() => as(who, () => q(`SELECT * FROM ${table}`))),
        ).toBe("42501");
      }
      for (const write of [
        `INSERT INTO blog_authors (name, slug) VALUES ('x', 'x')`,
        `UPDATE blog_authors SET name = 'x'`,
        `DELETE FROM blog_authors`,
        `INSERT INTO blog_audit_events (channel, action, target_type, result) VALUES ('panel', 'xxx', 'post', 'ok')`,
        `UPDATE blog_post_revisions SET channel = 'panel'`,
        `DELETE FROM blog_post_revisions`,
      ]) {
        expect(await sqlstate(() => as(who, () => db.exec(write)))).toBe(
          "42501",
        );
      }
    }
  });

  test("the service key writes the log and the bylines, reads the history, and changes neither the log nor the history", async () => {
    await as({ role: "service_role" }, async () => {
      await q(
        `INSERT INTO blog_audit_events (actor_id, actor_role, oauth_client_id, channel, action, target_type, target_id, result, reason, detail, request_id)
         VALUES ($1, 'staff', 'client-1', 'mcp', 'update_post', 'post', $2, 'refused', 'slug_locked', '{"field":"slug"}', 'gpt-run-0002')`,
        [STAFF, EXISTING],
      );
      expect(
        (await q(`SELECT count(*)::int AS n FROM blog_post_revisions`))[0],
      ).toMatchObject({ n: expect.any(Number) });
      const [author] = await q<{ id: string }>(
        `INSERT INTO blog_authors (name, slug, same_as) VALUES ('Bea', 'bea', ARRAY['https://example.org/bea']) RETURNING id`,
      );
      await q(`UPDATE blog_authors SET active = false WHERE id = $1`, [
        author!.id,
      ]);
    });
    for (const write of [
      `UPDATE blog_audit_events SET result = 'ok'`,
      `DELETE FROM blog_audit_events`,
      `INSERT INTO blog_post_revisions (post_id, version, action, snapshot, channel) VALUES ('${EXISTING}', 99, 'update', '{}', 'panel')`,
      `UPDATE blog_post_revisions SET channel = 'panel'`,
      `DELETE FROM blog_post_revisions`,
      `DELETE FROM blog_authors`,
    ]) {
      expect(
        await sqlstate(() =>
          as({ role: "service_role" }, () => db.exec(write)),
        ),
      ).toBe("42501");
    }
  });
});

describe("the constraints of the new tables", () => {
  test("an author has a name and a slug of the right shape, at most 10 links, a photo over https, and a slug of her own", async () => {
    const insert = (values: string) =>
      sqlstate(() =>
        q(
          `INSERT INTO blog_authors (name, slug, photo_url, same_as) VALUES ${values}`,
        ),
      );
    expect(await insert(`('Ok', 'ok-author', NULL, '{}')`)).toBe("none");
    expect(await insert(`('  ', 'blank-name', NULL, '{}')`)).toBe("23514");
    expect(await insert(`('Bad', 'Bad Slug', NULL, '{}')`)).toBe("23514");
    expect(await insert(`('Bad', 'trailing-', NULL, '{}')`)).toBe("23514");
    expect(
      await insert(`('Http', 'http-photo', 'http://x.org/a.jpg', '{}')`),
    ).toBe("23514");
    const eleven = `ARRAY[${Array.from({ length: 11 }, (_, i) => `'https://x.org/${i}'`).join(",")}]`;
    expect(await insert(`('Many', 'many-links', NULL, ${eleven})`)).toBe(
      "23514",
    );
    expect(await insert(`('Again', 'ok-author', NULL, '{}')`)).toBe("23505");
  });

  test("an author's linked account goes to NULL when the account goes", async () => {
    await q(
      `INSERT INTO profiles (id, role) VALUES ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'staff')`,
    );
    const [author] = await q<{ id: string }>(
      `INSERT INTO blog_authors (name, slug, profile_id) VALUES ('Linked', 'linked', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee') RETURNING id`,
    );
    await q(
      `DELETE FROM profiles WHERE id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'`,
    );
    expect(
      await q(`SELECT profile_id FROM blog_authors WHERE id = $1`, [
        author!.id,
      ]),
    ).toEqual([{ profile_id: null }]);
  });

  test("a log line has a known channel, target and result, an action and a reason of the right shape, and an object as detail", async () => {
    const insert = (values: string) =>
      sqlstate(() =>
        q(
          `INSERT INTO blog_audit_events (channel, action, target_type, result, reason, detail) VALUES ${values}`,
        ),
      );
    expect(
      await insert(`('cron', 'publish_post', 'post', 'ok', NULL, '{}')`),
    ).toBe("none");
    expect(
      await insert(`('browser', 'create_post', 'post', 'ok', NULL, '{}')`),
    ).toBe("23514");
    expect(
      await insert(`('panel', 'Create Post', 'post', 'ok', NULL, '{}')`),
    ).toBe("23514");
    expect(
      await insert(`('panel', 'create_post', 'booking', 'ok', NULL, '{}')`),
    ).toBe("23514");
    expect(
      await insert(`('panel', 'create_post', 'post', 'maybe', NULL, '{}')`),
    ).toBe("23514");
    expect(
      await insert(
        `('panel', 'create_post', 'post', 'refused', 'the database said X', '{}')`,
      ),
    ).toBe("23514");
    expect(
      await insert(`('panel', 'create_post', 'post', 'ok', NULL, '[]')`),
    ).toBe("23514");
  });

  test("a version is used once per post, and starts at 1", async () => {
    expect(
      await sqlstate(() =>
        q(
          `INSERT INTO blog_post_revisions (post_id, version, action, snapshot, channel) VALUES ($1, 1, 'update', '{}', 'database')`,
          [EXISTING],
        ),
      ),
    ).toBe("23505");
    expect(
      await sqlstate(() =>
        q(
          `INSERT INTO blog_post_revisions (post_id, version, action, snapshot, channel) VALUES ($1, 0, 'update', '{}', 'database')`,
          [EXISTING],
        ),
      ),
    ).toBe("23514");
  });
});

describe("the closing file", () => {
  let closed: PGlite;

  beforeAll(async () => {
    closed = await newDatabase();
    await closed.exec(sent(additive));
    // Before closing, the team writes from the browser, as production does.
    await as(
      { role: "authenticated", sub: STAFF },
      () =>
        q(
          `INSERT INTO blog_posts (title, slug, status) VALUES ('A draft', 'a-draft', 'draft')`,
          [],
          closed,
        ),
      closed,
    );
    await closed.exec(sent(closing));
    await closed.exec(sent(closing));
  }, 60_000);

  afterAll(async () => {
    await closed.close();
  });

  test("leaves exactly the three read policies, whatever was there", async () => {
    expect(
      await q(
        `SELECT tablename, policyname, cmd, roles::text AS roles FROM pg_policies
         WHERE tablename IN ('blog_posts', 'blog_categories') ORDER BY 1, 2`,
        [],
        closed,
      ),
    ).toEqual([
      {
        tablename: "blog_categories",
        policyname: "anyone_read_blog_categories",
        cmd: "SELECT",
        roles: "{anon,authenticated}",
      },
      {
        tablename: "blog_posts",
        policyname: "anyone_read_published_blog_posts",
        cmd: "SELECT",
        roles: "{anon,authenticated}",
      },
      {
        tablename: "blog_posts",
        policyname: "team_read_all_blog_posts",
        cmd: "SELECT",
        roles: "{authenticated}",
      },
    ]);
  });

  test("no browser role can write either table any more, the team included", async () => {
    for (const who of [
      { role: "anon" },
      { role: "authenticated", sub: ADMIN },
      { role: "authenticated", sub: STAFF },
    ] as Who[]) {
      for (const write of [
        `INSERT INTO blog_posts (title, slug) VALUES ('x', 'x-closed')`,
        `UPDATE blog_posts SET title = 'x'`,
        `DELETE FROM blog_posts`,
        `INSERT INTO blog_categories (name, slug) VALUES ('x', 'x-closed')`,
        `UPDATE blog_categories SET name = 'x'`,
        `DELETE FROM blog_categories`,
      ]) {
        expect(
          await sqlstate(() => as(who, () => closed.exec(write), closed)),
        ).toBe("42501");
      }
    }
  });

  test("the public reads what is published and every category; the team reads the drafts too; a client does not", async () => {
    const slugs = (who: Who) =>
      as(
        who,
        async () =>
          (
            await q<{ slug: string }>(
              `SELECT slug FROM blog_posts ORDER BY slug`,
              [],
              closed,
            )
          ).map((r) => r.slug),
        closed,
      );
    expect(await slugs({ role: "anon" })).toEqual(["already-here"]);
    expect(await slugs({ role: "authenticated", sub: CLIENT })).toEqual([
      "already-here",
    ]);
    expect(await slugs({ role: "authenticated", sub: STAFF })).toEqual([
      "a-draft",
      "already-here",
    ]);
    expect(await slugs({ role: "authenticated", sub: ADMIN })).toEqual([
      "a-draft",
      "already-here",
    ]);
    expect(
      await as(
        { role: "anon" },
        () => q(`SELECT slug FROM blog_categories`, [], closed),
        closed,
      ),
    ).toEqual([{ slug: "longevity" }]);
  });

  test("the service key still writes both, and the history still says who", async () => {
    const signed: Who = {
      role: "service_role",
      headers: { "x-blog-actor": ACTOR, "x-blog-channel": "panel" },
    };
    const [made] = await as(
      signed,
      () =>
        q<{ id: string }>(
          `INSERT INTO blog_posts (title, slug, category_id) VALUES ('Server', 'by-the-server', $1) RETURNING id`,
          [CATEGORY],
          closed,
        ),
      closed,
    );
    await as(
      signed,
      () =>
        q(
          `UPDATE blog_categories SET name = 'Longevity!' WHERE id = $1`,
          [CATEGORY],
          closed,
        ),
      closed,
    );
    expect(await revisions(made!.id, closed)).toEqual([
      expect.objectContaining({
        action: "insert",
        channel: "panel",
        actor_id: ACTOR,
      }),
    ]);
  });
});
