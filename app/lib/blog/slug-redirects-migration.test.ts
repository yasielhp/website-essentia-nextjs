import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

/**
 * The redirects' migration, `20261228_blog_slug_redirects.sql`, applied as it
 * is to a Postgres in memory, twice (it can be run again), over a stand-in of
 * `blog_posts` and the live roles' stand-ins (`anon` and `authenticated` with
 * the schema's default grants, `service_role` BYPASSRLS with ALL by default,
 * as the VPS gives a new table).
 *
 * What cannot be shown here: the live database's own state (the file is not
 * applied), and PostgREST's parsing of the module's queries.
 */
const FILE = "20261228_blog_slug_redirects.sql";
const source = readFileSync(
  join(import.meta.dir, "..", "..", "..", "insforge", "migrations", FILE),
  "utf8",
);

/** The file as a client would send it: no comment line and no BEGIN/COMMIT. */
const sent = (text: string) =>
  text
    .split("\n")
    .filter((line) => !line.startsWith("--") && !/^(BEGIN|COMMIT);$/.test(line))
    .join("\n");

/** The ROLLBACK block of the header, as a client would send it. */
const rollback = () => {
  const lines = source.split("\n");
  const start = lines.findIndex((line) => /^-- ROLLBACK/.test(line));
  return lines
    .slice(start + 1)
    .filter((line) => line.startsWith("--   "))
    .map((line) => line.slice(5))
    .join("\n");
};

const POST = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";

const STAND_INS = `
  CREATE ROLE anon NOLOGIN;
  CREATE ROLE authenticated NOLOGIN;
  CREATE ROLE service_role NOLOGIN BYPASSRLS;
  CREATE ROLE app_owner NOLOGIN;
  GRANT ALL ON SCHEMA public TO app_owner;
  GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO anon, authenticated;
  ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA public
    GRANT ALL ON TABLES TO service_role;
  SET ROLE app_owner;
  CREATE TABLE public.blog_posts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title text NOT NULL,
    slug text NOT NULL UNIQUE,
    slug_es text,
    status text NOT NULL DEFAULT 'draft'
  );
  ALTER TABLE public.blog_posts ENABLE ROW LEVEL SECURITY;
  CREATE POLICY "anyone_read_published_blog_posts" ON public.blog_posts FOR SELECT TO anon, authenticated
    USING (status = 'published'::text);
  INSERT INTO public.blog_posts (id, title, slug, status) VALUES
    ('${POST}', 'Renamed', 'renamed', 'published'),
    ('${OTHER}', 'Other', 'other', 'draft');
`;

let db: PGlite;

async function as<T>(
  role: "owner" | "anon" | "authenticated" | "service_role",
  run: () => Promise<T>,
): Promise<T> {
  await db.exec(
    `RESET ROLE; SET ROLE ${role === "owner" ? "app_owner" : role}`,
  );
  try {
    return await run();
  } finally {
    await db.exec("RESET ROLE; SET ROLE app_owner");
  }
}

const q = async <T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> => (await db.query<T>(sql, params)).rows;

async function sqlstate(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return "none";
  } catch (error) {
    return (error as { code?: string }).code ?? "no code";
  }
}

const privileges = (role: string) =>
  q<{ privilege_type: string }>(
    `SELECT privilege_type FROM information_schema.role_table_grants
     WHERE table_name = 'blog_slug_redirects' AND grantee = $1 ORDER BY 1`,
    [role],
  ).then((rows) => rows.map((r) => r.privilege_type));

beforeAll(async () => {
  db = new PGlite();
  await db.exec(STAND_INS);
  await db.exec(sent(source));
  await db.exec(sent(source));
}, 60_000);

afterAll(async () => {
  await db.close();
});

describe("the file", () => {
  test("says on its first line whether it is applied, opens with no comment, and has its own transaction", () => {
    expect(source.split("\n")[0]).toMatch(
      /^-- (NOT APPLIED|APPLIED to the VPS)/,
    );
    expect(sent(source).trimStart().startsWith("--")).toBe(false);
    expect(/^BEGIN;$/m.test(source) && /^COMMIT;$/m.test(source)).toBe(true);
  });

  test("its rollback, run, takes the table away", async () => {
    const fresh = new PGlite();
    await fresh.exec(STAND_INS);
    await fresh.exec(sent(source));
    await fresh.exec(rollback());
    const { rows } = await fresh.query(
      `SELECT 1 FROM information_schema.tables WHERE table_name = 'blog_slug_redirects'`,
    );
    expect(rows).toEqual([]);
    await fresh.close();
  });
});

describe("the table", () => {
  test("an old slug is kept once, in the shape of a slug, for a post that exists", async () => {
    await q(
      `INSERT INTO blog_slug_redirects (old_slug, post_id) VALUES ('the-old-slug', $1)`,
      [POST],
    );
    expect(
      await sqlstate(() =>
        q(
          `INSERT INTO blog_slug_redirects (old_slug, post_id) VALUES ('the-old-slug', $1)`,
          [OTHER],
        ),
      ),
    ).toBe("23505");
    for (const bad of [
      "Upper-Case",
      "trailing-",
      "with space",
      "a".repeat(121),
    ]) {
      expect(
        await sqlstate(() =>
          q(
            `INSERT INTO blog_slug_redirects (old_slug, post_id) VALUES ($1, $2)`,
            [bad, POST],
          ),
        ),
      ).toBe("23514");
    }
    expect(
      await sqlstate(() =>
        q(
          `INSERT INTO blog_slug_redirects (old_slug, post_id) VALUES ('orphan', '44444444-4444-4444-8444-444444444444')`,
        ),
      ),
    ).toBe("23503");
  });

  test("a post deleted takes its redirects with it", async () => {
    await q(
      `INSERT INTO blog_slug_redirects (old_slug, post_id) VALUES ('other-before', $1)`,
      [OTHER],
    );
    await q(`DELETE FROM blog_posts WHERE id = $1`, [OTHER]);
    expect(
      await q(`SELECT old_slug FROM blog_slug_redirects WHERE post_id = $1`, [
        OTHER,
      ]),
    ).toEqual([]);
  });
});

describe("who reads and who writes", () => {
  test("RLS is on with one policy: everybody reads", async () => {
    expect(
      await q(
        `SELECT relrowsecurity FROM pg_class WHERE relname = 'blog_slug_redirects'`,
      ),
    ).toEqual([{ relrowsecurity: true }]);
    expect(
      await q(
        `SELECT policyname, cmd, roles::text[] AS roles, qual FROM pg_policies WHERE tablename = 'blog_slug_redirects'`,
      ),
    ).toEqual([
      {
        policyname: "anyone_read_blog_slug_redirects",
        cmd: "SELECT",
        roles: ["anon", "authenticated"],
        qual: "true",
      },
    ]);
  });

  test("the browser's roles hold SELECT only; the service key SELECT, INSERT and DELETE, never UPDATE", async () => {
    expect(await privileges("anon")).toEqual(["SELECT"]);
    expect(await privileges("authenticated")).toEqual(["SELECT"]);
    expect(await privileges("service_role")).toEqual([
      "DELETE",
      "INSERT",
      "SELECT",
    ]);
  });

  test("the public key reads a redirect and the post it points at; it cannot write one", async () => {
    expect(
      await as("anon", () =>
        q(
          `SELECT p.slug FROM blog_slug_redirects r JOIN blog_posts p ON p.id = r.post_id
           WHERE r.old_slug = 'the-old-slug'`,
        ),
      ),
    ).toEqual([{ slug: "renamed" }]);
    expect(
      await sqlstate(() =>
        as("anon", () =>
          q(
            `INSERT INTO blog_slug_redirects (old_slug, post_id) VALUES ('from-the-browser', $1)`,
            [POST],
          ),
        ),
      ),
    ).toBe("42501");
    expect(
      await sqlstate(() =>
        as("authenticated", () =>
          q(`DELETE FROM blog_slug_redirects WHERE old_slug = 'the-old-slug'`),
        ),
      ),
    ).toBe("42501");
  });

  test("the service key writes and deletes, and cannot change a row", async () => {
    await as("service_role", () =>
      q(
        `INSERT INTO blog_slug_redirects (old_slug, post_id) VALUES ('from-the-module', $1)`,
        [POST],
      ),
    );
    expect(
      await sqlstate(() =>
        as("service_role", () =>
          q(
            `UPDATE blog_slug_redirects SET old_slug = 'edited' WHERE old_slug = 'from-the-module'`,
          ),
        ),
      ),
    ).toBe("42501");
    await as("service_role", () =>
      q(`DELETE FROM blog_slug_redirects WHERE old_slug = 'from-the-module'`),
    );
    expect(
      await q(
        `SELECT 1 FROM blog_slug_redirects WHERE old_slug = 'from-the-module'`,
      ),
    ).toEqual([]);
  });
});
