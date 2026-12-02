import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { newPglite } from "./test-helpers";

/**
 * storage-policies.sql and rewrite-urls.sql on PGlite, with a stand-in for
 * storage.objects (bucket_id, name, RLS on) and for blog_posts. Not shown: the
 * real Storage server, who owns storage.objects on a real Supabase.
 */
const read = (name: string) =>
  readFileSync(join(import.meta.dir, name), "utf8");
const POLICIES = read("storage-policies.sql");
const REWRITE = read("rewrite-urls.sql");

describe("storage-policies.sql", () => {
  test("the four events policies behave as the source's did, per role and per bucket", async () => {
    const pg = newPglite();
    await pg.exec(`
      CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE supabase_admin;
      CREATE SCHEMA storage;
      CREATE TABLE storage.objects (id serial PRIMARY KEY, bucket_id text NOT NULL, name text NOT NULL);
      ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
      GRANT USAGE ON SCHEMA storage TO anon, authenticated;
      GRANT ALL ON storage.objects TO anon, authenticated;
      GRANT USAGE ON ALL SEQUENCES IN SCHEMA storage TO anon, authenticated;
      INSERT INTO storage.objects (bucket_id, name) VALUES ('events', 'races/a.webp'), ('consents', 'u/1.png'), ('blog', 'covers/b.webp');
    `);
    await pg.exec(POLICIES);
    await pg.exec(POLICIES); // idempotent
    const names = (
      await pg.query<{ policyname: string }>(
        "SELECT policyname FROM pg_policies WHERE schemaname='storage' ORDER BY 1",
      )
    ).rows.map((r) => r.policyname);
    expect(names).toEqual([
      "authenticated_delete_events",
      "authenticated_update_events",
      "authenticated_upload_events",
      "public_read_events",
    ]);

    const as = async (role: string, sql: string) => {
      await pg.exec(`SET ROLE ${role}`);
      try {
        return (await pg.query<Record<string, unknown>>(sql)).rows;
      } catch (e) {
        return `error: ${(e as Error).message}`;
      } finally {
        await pg.exec("RESET ROLE");
      }
    };
    expect(
      await as("anon", "SELECT bucket_id FROM storage.objects ORDER BY id"),
    ).toEqual([{ bucket_id: "events" }]);
    expect(
      await as(
        "authenticated",
        "SELECT bucket_id FROM storage.objects ORDER BY id",
      ),
    ).toEqual([{ bucket_id: "events" }]);
    expect(
      await as(
        "authenticated",
        "INSERT INTO storage.objects (bucket_id, name) VALUES ('events', 'x') RETURNING name",
      ),
    ).toEqual([{ name: "x" }]);
    expect(
      String(
        await as(
          "authenticated",
          "INSERT INTO storage.objects (bucket_id, name) VALUES ('consents', 'x') RETURNING name",
        ),
      ),
    ).toContain("row-level security");
    expect(
      String(
        await as(
          "anon",
          "INSERT INTO storage.objects (bucket_id, name) VALUES ('events', 'y') RETURNING name",
        ),
      ),
    ).toContain("row-level security");
    expect(
      await as(
        "authenticated",
        "UPDATE storage.objects SET name = 'z' WHERE name = 'x' RETURNING name",
      ),
    ).toEqual([{ name: "z" }]);
    expect(
      await as(
        "authenticated",
        "UPDATE storage.objects SET bucket_id = 'consents' WHERE name = 'z' RETURNING name",
      ).then(String),
    ).toContain("row-level security");
    expect(
      await as(
        "authenticated",
        "DELETE FROM storage.objects WHERE bucket_id = 'consents' RETURNING name",
      ),
    ).toEqual([]);
    expect(
      await as(
        "authenticated",
        "DELETE FROM storage.objects WHERE name = 'z' RETURNING name",
      ),
    ).toEqual([{ name: "z" }]);
    await pg.close();
  });

  test("each policy equals the one read from the live database on 2026-12-02 (bucket became bucket_id)", () => {
    // storage-policies.json of the lead's read-only query of Insforge, kept here as data
    const live = [
      {
        policyname: "authenticated_delete_events",
        cmd: "DELETE",
        roles: "authenticated",
        qual: "bucket_id = 'events'",
        check: null,
      },
      {
        policyname: "authenticated_update_events",
        cmd: "UPDATE",
        roles: "authenticated",
        qual: "bucket_id = 'events'",
        check: "bucket_id = 'events'",
      },
      {
        policyname: "authenticated_upload_events",
        cmd: "INSERT",
        roles: "authenticated",
        qual: null,
        check: "bucket_id = 'events'",
      },
      {
        policyname: "public_read_events",
        cmd: "SELECT",
        roles: "public",
        qual: "bucket_id = 'events'",
        check: null,
      },
    ];
    const statements = POLICIES.split("\n")
      .filter((l) => !l.startsWith("--"))
      .join(" ")
      .split(";")
      .map((x) => x.replace(/\s+/g, " ").trim())
      .filter((x) => x.startsWith("CREATE POLICY"));
    expect(statements.length).toBe(live.length);
    for (const row of live) {
      const st = statements.find((x) =>
        x.startsWith(`CREATE POLICY ${row.policyname} ON storage.objects`),
      );
      expect(st, row.policyname).toBeDefined();
      expect(st).toContain(`FOR ${row.cmd} TO ${row.roles}`);
      if (row.qual) expect(st).toContain(`USING (${row.qual})`);
      else expect(st).not.toContain("USING");
      if (row.check) expect(st).toContain(`WITH CHECK (${row.check})`);
      else expect(st).not.toContain("WITH CHECK");
    }
  });
});

describe("rewrite-urls.sql", () => {
  const OLD = "https://abc123.eu-central.insforge.app";
  const NEW = "https://supabase.example.test";
  const filled = REWRITE.replaceAll("REPLACE_WITH_OLD_BASE", OLD).replaceAll(
    "REPLACE_WITH_NEW_BASE",
    NEW,
  );

  async function blog(withUnknownShape = false) {
    const pg = newPglite();
    await pg.exec(`
      CREATE ROLE supabase_admin;
      CREATE TABLE public.blog_posts (id serial PRIMARY KEY, title text, cover_image_url text, seo_og_image_url text);
      INSERT INTO public.blog_posts (title, cover_image_url, seo_og_image_url) VALUES
        ('a', '${OLD}/api/storage/buckets/blog/objects/covers%2F1779-the-healing-power.webp', '${OLD}/api/storage/buckets/blog/objects/covers/1779-x.webp'),
        ('b', 'https://elsewhere.example.test/img.png', NULL),
        ('c', NULL, NULL),
        ('d', '${withUnknownShape ? `${OLD}/some/other/shape.png` : `${NEW}/x/other/shape.png`}', '${NEW}/storage/v1/object/public/blog/covers/already.webp'),
        ('e', '${OLD}/api/storage/buckets/events/objects/races/q.webp?x=1', NULL);
    `);
    return pg;
  }
  const rows = async (pg: Awaited<ReturnType<typeof blog>>) =>
    (
      await pg.query<Record<string, string | null>>(
        "SELECT title, cover_image_url AS c, seo_og_image_url AS s FROM public.blog_posts ORDER BY id",
      )
    ).rows;

  test("rewrites both columns to Supabase's public shape and only those", async () => {
    const pg = await blog();
    await pg.exec(filled);
    const r = await rows(pg);
    expect(r[0]).toEqual({
      title: "a",
      c: `${NEW}/storage/v1/object/public/blog/covers/1779-the-healing-power.webp`,
      s: `${NEW}/storage/v1/object/public/blog/covers/1779-x.webp`,
    });
    expect(r[1]).toEqual({
      title: "b",
      c: "https://elsewhere.example.test/img.png",
      s: null,
    });
    expect(r[2]).toEqual({ title: "c", c: null, s: null });
    expect(r[4].c).toBe(
      `${NEW}/storage/v1/object/public/events/races/q.webp?x=1`,
    );
    await pg.close();
  });

  test("a value of an unknown shape makes the run fail, names it, and applies nothing at all", async () => {
    const pg = await blog(true);
    await expect(pg.exec(filled)).rejects.toThrow(
      /still stored after the rewrite \(nothing was applied\):\n  blog_posts\.cover_image_url: 1 row\(s\)/,
    );
    // the first row was rewritable, and the transaction took its rewrite back too
    const r = await rows(pg);
    expect(r[0].c).toContain("%2F");
    expect(r[3].c).toBe(`${OLD}/some/other/shape.png`);
    await pg.close();
  });

  test("the leftover scan covers every text, varchar, json, jsonb and array column of every table, in any case and with http", async () => {
    const pg = await blog();
    await pg.exec(`
      CREATE TABLE public.races (id int, image_url text, meta jsonb, tags text[], note varchar(100), n int);
      INSERT INTO public.races VALUES
        (1, 'https://supabase.example.test/x.webp', '{"gallery":["HTTP://ABC123.EU-CENTRAL.INSFORGE.APP/z.webp"]}', '{}', 'fine', 1),
        (2, NULL, NULL, ARRAY['https://abc123.eu-central.insforge.app/q'], 'see abc123.eu-central.insforge.app', 2);
    `);
    await expect(pg.exec(filled)).rejects.toThrow(
      /races\.meta: 1 row\(s\)\n  races\.note: 1 row\(s\)\n  races\.tags: 1 row\(s\)/,
    );
    await pg.close();
  });

  test("a clean database passes and says how many columns it looked at", async () => {
    const pg = await blog();
    await pg.exec(
      `CREATE TABLE public.races (id int, image_url text, meta jsonb); INSERT INTO public.races VALUES (1, 'https://elsewhere.test/x', '{"a":1}')`,
    );
    await pg.exec(filled);
    await pg.close();
  });

  test("a second run changes no row", async () => {
    const pg = await blog();
    await pg.exec(filled);
    const first = JSON.stringify(await rows(pg));
    const changed = await pg.query(
      "UPDATE public.blog_posts SET title = title WHERE false",
    );
    expect(changed.affectedRows).toBe(0);
    await pg.exec(filled);
    expect(JSON.stringify(await rows(pg))).toBe(first);
    // and not even an UPDATE is issued: a trigger counts the writes
    await pg.exec(`
      CREATE TABLE public.writes (n int);
      CREATE FUNCTION public.count_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO public.writes VALUES (1); RETURN NEW; END $$;
      CREATE TRIGGER t BEFORE UPDATE ON public.blog_posts FOR EACH ROW EXECUTE FUNCTION public.count_write();
    `);
    await pg.exec(filled);
    expect(
      (await pg.query("SELECT count(*)::int AS n FROM public.writes")).rows,
    ).toEqual([{ n: 0 }]);
    await pg.close();
  });

  test("the table's updated_at trigger does not fire, and is on again afterwards (a real blog_posts has one: the run changed updated_at, 2026-12-02)", async () => {
    const pg = await blog();
    await pg.exec(`
      ALTER TABLE public.blog_posts ADD COLUMN updated_at timestamptz NOT NULL DEFAULT '2026-01-01 00:00:00+00';
      CREATE FUNCTION public.touch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
      CREATE TRIGGER blog_posts_updated_at BEFORE UPDATE ON public.blog_posts FOR EACH ROW EXECUTE FUNCTION public.touch();
    `);
    await pg.exec(filled);
    const stamps = (
      await pg.query<{ updated_at: string }>(
        "SELECT DISTINCT updated_at::text AS updated_at FROM public.blog_posts",
      )
    ).rows;
    expect(stamps).toEqual([{ updated_at: "2026-01-01 00:00:00+00" }]);
    // the rewrite happened, and the trigger works again for the next edit
    expect((await rows(pg))[0].c).toContain("/storage/v1/object/public/blog/");
    const state = (
      await pg.query<{ tgenabled: string }>(
        "SELECT tgenabled FROM pg_trigger WHERE tgname = 'blog_posts_updated_at'",
      )
    ).rows;
    expect(state).toEqual([{ tgenabled: "O" }]);
    await pg.exec(
      "UPDATE public.blog_posts SET title = 'edited' WHERE title = 'a'",
    );
    expect(
      (
        await pg.query<{ fresh: boolean }>(
          "SELECT updated_at > '2026-06-01' AS fresh FROM public.blog_posts WHERE title = 'edited'",
        )
      ).rows,
    ).toEqual([{ fresh: true }]);
    await pg.close();
  });

  test("a trigger that is already disabled stops the run before anything is written (the final ENABLE would switch it on)", async () => {
    const pg = await blog();
    await pg.exec(`
      CREATE FUNCTION public.noop() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
      CREATE TRIGGER off_on_purpose BEFORE UPDATE ON public.blog_posts FOR EACH ROW EXECUTE FUNCTION public.noop();
      ALTER TABLE public.blog_posts DISABLE TRIGGER off_on_purpose;
    `);
    await expect(pg.exec(filled)).rejects.toThrow(
      /not enabled \(off_on_purpose\)/,
    );
    expect((await rows(pg))[0].c).toContain("insforge.app");
    await pg.close();
  });

  test("works with the parameters set in the session instead of edited in the file", async () => {
    const pg = await blog();
    await pg.exec(`SET app.old_base = '${OLD}/'; SET app.new_base = '${NEW}';`);
    await pg.exec(REWRITE);
    expect((await rows(pg))[0].c).toBe(
      `${NEW}/storage/v1/object/public/blog/covers/1779-the-healing-power.webp`,
    );
    await pg.close();
  });

  test("refuses to run with the placeholders unedited, with a base that has a path, or with nested bases", async () => {
    for (const sql of [
      REWRITE,
      REWRITE.replaceAll("REPLACE_WITH_OLD_BASE", `${OLD}/path`).replaceAll(
        "REPLACE_WITH_NEW_BASE",
        NEW,
      ),
      REWRITE.replaceAll("REPLACE_WITH_OLD_BASE", OLD).replaceAll(
        "REPLACE_WITH_NEW_BASE",
        `${OLD}`,
      ),
    ]) {
      const pg = await blog();
      await expect(pg.exec(sql)).rejects.toThrow(/rewrite-urls/);
      expect((await rows(pg))[0].c).toContain("%2F");
      await pg.close();
    }
  });
});

describe("the target guard of the SQL files", () => {
  /** An Insforge-like connection: project_admin exists, supabase_admin does not. */
  async function sourceLike() {
    const pg = newPglite();
    await pg.exec(`
      CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
      CREATE ROLE project_admin NOLOGIN;
      CREATE SCHEMA storage;
      CREATE TABLE storage.objects (id serial PRIMARY KEY, bucket_id text, name text);
      CREATE TABLE public.blog_posts (id serial PRIMARY KEY, cover_image_url text, seo_og_image_url text);
      INSERT INTO public.blog_posts (cover_image_url) VALUES ('https://abc.insforge.app/api/storage/buckets/blog/objects/a.webp');
    `);
    return pg;
  }
  const files = {
    "prepare-target.sql": read("prepare-target.sql"),
    "service-role-grants.sql": read("service-role-grants.sql"),
    "storage-policies.sql": POLICIES,
    "rewrite-urls.sql": REWRITE.replaceAll(
      "REPLACE_WITH_OLD_BASE",
      "https://abc.insforge.app",
    ).replaceAll("REPLACE_WITH_NEW_BASE", "https://supabase.example.test"),
  };

  for (const [name, sql] of Object.entries(files)) {
    test(`${name} refuses an Insforge-like connection and changes nothing`, async () => {
      const pg = await sourceLike();
      await expect(pg.exec(sql)).rejects.toThrow(
        /does not look like the Supabase target/,
      );
      expect(
        (await pg.query("SELECT cover_image_url FROM public.blog_posts")).rows,
      ).toEqual([
        {
          cover_image_url:
            "https://abc.insforge.app/api/storage/buckets/blog/objects/a.webp",
        },
      ]);
      expect(
        (await pg.query("SELECT count(*)::int AS n FROM pg_policies")).rows,
      ).toEqual([{ n: 0 }]);
      expect(
        (
          await pg.query(
            "SELECT 1 FROM pg_namespace WHERE nspname = 'extensions'",
          )
        ).rows,
      ).toEqual([]);
      await pg.close();
    });

    test(`${name} also refuses a database that has neither role`, async () => {
      const pg = newPglite();
      await expect(pg.exec(sql)).rejects.toThrow(
        /does not look like the Supabase target/,
      );
      await pg.close();
    });
  }
});
