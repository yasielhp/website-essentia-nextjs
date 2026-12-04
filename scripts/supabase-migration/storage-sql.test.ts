import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { newPglite } from "./test-helpers";

/**
 * storage-policies.sql and rewrite-urls.sql on PGlite, with a stand-in for
 * storage.objects (bucket_id, name, RLS on), for auth.uid() and the project's
 * get_user_role over a profiles table, and for blog_posts. Not shown: the
 * real Storage server, who owns storage.objects on a real Supabase (see
 * app/lib/storage-url.live.test.ts, which asks a real one).
 */
const read = (name: string) =>
  readFileSync(join(import.meta.dir, name), "utf8");
const POLICIES = read("storage-policies.sql");
const REWRITE = read("rewrite-urls.sql");

/** The policies' names, as the file sets them (sorted, as pg_policies is asked for them). */
const POLICY_NAMES = [
  "admin_staff_delete_events",
  "admin_staff_update_events",
  "admin_staff_upload_events",
  "public_read_events",
];
const FORMER_OPEN_NAMES = [
  "authenticated_delete_events",
  "authenticated_update_events",
  "authenticated_upload_events",
];

const ID = {
  admin: "a0000000-0000-4000-8000-000000000001",
  staff: "a0000000-0000-4000-8000-000000000002",
  partner: "a0000000-0000-4000-8000-000000000003",
  client: "a0000000-0000-4000-8000-000000000004",
  noProfile: "a0000000-0000-4000-8000-000000000005",
};

/** The roles, auth.uid() and storage.objects of a Supabase (RLS on, no policy): what the file finds. */
const SUPABASE_STORAGE_SQL = `
  CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE supabase_admin;
  CREATE SCHEMA auth;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
    AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  CREATE SCHEMA storage;
  CREATE TABLE storage.objects (id serial PRIMARY KEY, bucket_id text NOT NULL, name text NOT NULL);
  ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
  GRANT USAGE ON SCHEMA auth, storage, public TO anon, authenticated;
  GRANT ALL ON storage.objects TO anon, authenticated;
  GRANT USAGE ON ALL SEQUENCES IN SCHEMA storage TO anon, authenticated;
`;

/**
 * The project's get_user_role as the repository's 20261124 migration leaves it (the caller's
 * own role only, SECURITY DEFINER, EXECUTE for authenticated and nobody else) over a
 * `profiles` table the browser roles cannot read at all: only the definer function does.
 */
const GET_USER_ROLE_SQL = `
  CREATE TABLE public.profiles (id uuid PRIMARY KEY, role text NOT NULL);
  ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
  CREATE FUNCTION public.get_user_role(user_id uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
    AS $function$ SELECT role FROM profiles WHERE id = user_id AND id = auth.uid() $function$;
  REVOKE EXECUTE ON FUNCTION public.get_user_role(uuid) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.get_user_role(uuid) TO authenticated;
  INSERT INTO public.profiles (id, role) VALUES
    ('${ID.admin}', 'admin'), ('${ID.staff}', 'staff'), ('${ID.partner}', 'partner'), ('${ID.client}', 'client');
`;

describe("storage-policies.sql", () => {
  /** A Supabase-like target: roles, auth.uid(), storage.objects and the project's get_user_role. */
  async function target() {
    const pg = newPglite();
    await pg.exec(SUPABASE_STORAGE_SQL);
    await pg.exec(GET_USER_ROLE_SQL);
    return pg;
  }
  type Pg = Awaited<ReturnType<typeof target>>;

  /** Runs `sql` as `role`, with `sub` as the JWT's subject; a refusal comes back as `error: ...`. */
  const as = async (pg: Pg, role: string, sql: string, sub?: string) => {
    await pg.exec(`SET ROLE ${role}`);
    if (sub)
      await pg.query(
        `SELECT set_config('request.jwt.claim.sub', '${sub}', false)`,
      );
    try {
      return (await pg.query<Record<string, unknown>>(sql)).rows;
    } catch (e) {
      return `error: ${(e as Error).message}`;
    } finally {
      await pg.exec("RESET ROLE");
      await pg.query(`SELECT set_config('request.jwt.claim.sub', '', false)`);
    }
  };
  const names = async (pg: Pg) =>
    (
      await pg.query<{ policyname: string }>(
        "SELECT policyname FROM pg_policies WHERE schemaname='storage' ORDER BY 1",
      )
    ).rows.map((r) => r.policyname);
  const objects = async (pg: Pg) =>
    (
      await pg.query<{ bucket_id: string; name: string }>(
        "SELECT bucket_id, name FROM storage.objects ORDER BY id",
      )
    ).rows.map((r) => `${r.bucket_id}/${r.name}`);

  test("the four policies: reads are public, writes to events are for admin and staff only, per role and per bucket", async () => {
    const pg = await target();
    await pg.exec(`
      INSERT INTO storage.objects (bucket_id, name) VALUES ('events', 'races/a.webp'), ('consents', 'u/1.png'), ('blog', 'covers/b.webp');
    `);
    await pg.exec(POLICIES);
    await pg.exec(POLICIES); // idempotent
    expect(await names(pg)).toEqual(POLICY_NAMES);

    // reads: events for everybody (the public key included), the rest for nobody
    for (const [role, sub] of [
      ["anon", undefined],
      ["authenticated", ID.admin],
      ["authenticated", ID.staff],
      ["authenticated", ID.partner],
      ["authenticated", ID.client],
      ["authenticated", ID.noProfile],
    ] as const) {
      expect(
        await as(
          pg,
          role,
          "SELECT bucket_id FROM storage.objects ORDER BY id",
          sub,
        ),
        `${role} ${sub ?? ""}`,
      ).toEqual([{ bucket_id: "events" }]);
    }

    // writes to events, account by account: the allowed ones and the refused ones
    const accounts = {
      admin: { sub: ID.admin, writes: true },
      staff: { sub: ID.staff, writes: true },
      partner: { sub: ID.partner, writes: false },
      client: { sub: ID.client, writes: false },
      noProfile: { sub: ID.noProfile, writes: false },
    };
    for (const [key, { sub, writes }] of Object.entries(accounts)) {
      const insert = await as(
        pg,
        "authenticated",
        `INSERT INTO storage.objects (bucket_id, name) VALUES ('events', 'up-${key}') RETURNING name`,
        sub,
      );
      if (writes)
        expect(insert, `${key} inserts`).toEqual([{ name: `up-${key}` }]);
      else
        expect(String(insert), `${key} insert`).toContain("row-level security");
    }
    // an object each account tries to rename, then to delete (RLS answers a refused UPDATE or DELETE with no row, not an error)
    for (const key of Object.keys(accounts)) {
      await pg.exec(
        `INSERT INTO storage.objects (bucket_id, name) VALUES ('events', 'obj-${key}')`,
      );
    }
    for (const [key, { sub, writes }] of Object.entries(accounts)) {
      expect(
        await as(
          pg,
          "authenticated",
          `UPDATE storage.objects SET name = 'obj-${key}-new' WHERE bucket_id = 'events' AND name = 'obj-${key}' RETURNING name`,
          sub,
        ),
        `${key} updates`,
      ).toEqual(writes ? [{ name: `obj-${key}-new` }] : []);
      expect(
        await as(
          pg,
          "authenticated",
          `DELETE FROM storage.objects WHERE bucket_id = 'events' AND name LIKE 'obj-${key}%' RETURNING name`,
          sub,
        ),
        `${key} deletes`,
      ).toEqual(writes ? [{ name: `obj-${key}-new` }] : []);
    }
    // what is left proves it from the other side: only the refused accounts' objects, untouched
    expect(await objects(pg)).toEqual([
      "events/races/a.webp",
      "consents/u/1.png",
      "blog/covers/b.webp",
      "events/up-admin",
      "events/up-staff",
      "events/obj-partner",
      "events/obj-client",
      "events/obj-noProfile",
    ]);

    // the public key writes nothing
    expect(
      String(
        await as(
          pg,
          "anon",
          "INSERT INTO storage.objects (bucket_id, name) VALUES ('events', 'y') RETURNING name",
        ),
      ),
    ).toContain("row-level security");
    expect(
      await as(
        pg,
        "anon",
        "UPDATE storage.objects SET name = 'z' WHERE bucket_id = 'events' RETURNING name",
      ),
    ).toEqual([]);
    expect(
      await as(
        pg,
        "anon",
        "DELETE FROM storage.objects WHERE bucket_id = 'events' RETURNING name",
      ),
    ).toEqual([]);

    // an administrator or staff is still bound to the bucket: no other bucket, and nothing moves out of events
    for (const sub of [ID.admin, ID.staff]) {
      expect(
        String(
          await as(
            pg,
            "authenticated",
            "INSERT INTO storage.objects (bucket_id, name) VALUES ('consents', 'x') RETURNING name",
            sub,
          ),
        ),
      ).toContain("row-level security");
      expect(
        await as(
          pg,
          "authenticated",
          "DELETE FROM storage.objects WHERE bucket_id = 'consents' RETURNING name",
          sub,
        ),
      ).toEqual([]);
      expect(
        await as(
          pg,
          "authenticated",
          "SELECT name FROM storage.objects WHERE bucket_id = 'consents'",
          sub,
        ),
      ).toEqual([]);
    }
    expect(
      String(
        await as(
          pg,
          "authenticated",
          "UPDATE storage.objects SET bucket_id = 'consents' WHERE name = 'up-admin' RETURNING name",
          ID.admin,
        ),
      ),
    ).toContain("row-level security");
    expect(await objects(pg)).toContain("events/up-admin");
    await pg.close();
  });

  test("the former open policies (any signed-in account may write) are dropped, so a target that took an earlier file ends with the four", async () => {
    const pg = await target();
    await pg.exec(`
      CREATE POLICY authenticated_upload_events ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'events');
      CREATE POLICY authenticated_update_events ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = 'events') WITH CHECK (bucket_id = 'events');
      CREATE POLICY authenticated_delete_events ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'events');
      CREATE POLICY public_read_events ON storage.objects FOR SELECT TO public USING (bucket_id = 'events');
    `);
    expect(await names(pg)).toEqual([
      ...FORMER_OPEN_NAMES,
      "public_read_events",
    ]);
    // before: a client writes
    expect(
      await as(
        pg,
        "authenticated",
        "INSERT INTO storage.objects (bucket_id, name) VALUES ('events', 'c') RETURNING name",
        ID.client,
      ),
    ).toEqual([{ name: "c" }]);
    await pg.exec(POLICIES);
    expect(await names(pg)).toEqual(POLICY_NAMES);
    expect(
      String(
        await as(
          pg,
          "authenticated",
          "INSERT INTO storage.objects (bucket_id, name) VALUES ('events', 'd') RETURNING name",
          ID.client,
        ),
      ),
    ).toContain("row-level security");
    await pg.close();
  });

  test("it stops with a clear message, before writing anything, when public.get_user_role(uuid) is missing, is not SECURITY DEFINER or cannot be executed by authenticated", async () => {
    const cases: [string, string, RegExp][] = [
      [
        "missing",
        "DROP FUNCTION public.get_user_role(uuid)",
        /get_user_role\(uuid\) does not exist: run restore\.ts first/,
      ],
      [
        "invoker's rights",
        "ALTER FUNCTION public.get_user_role(uuid) SECURITY INVOKER",
        /not SECURITY DEFINER/,
      ],
      [
        "not executable",
        "REVOKE EXECUTE ON FUNCTION public.get_user_role(uuid) FROM authenticated",
        /authenticated cannot EXECUTE/,
      ],
    ];
    for (const [label, breakIt, message] of cases) {
      const pg = await target();
      await pg.exec(breakIt);
      await pg.exec(
        "CREATE POLICY public_read_events ON storage.objects FOR SELECT TO public USING (bucket_id = 'events')",
      );
      await expect(pg.exec(POLICIES), label).rejects.toThrow(message);
      // nothing was dropped or created: the policy that was there is the one that is there
      expect(await names(pg), label).toEqual(["public_read_events"]);
      await pg.close();
    }
  });

  test("a stray policy makes the assertion raise and the whole file rolls back", async () => {
    const pg = await target();
    await pg.exec(POLICIES);
    await pg.exec(
      "CREATE POLICY zz_stray ON storage.objects FOR SELECT TO anon USING (bucket_id = 'consents')",
    );
    await pg.exec("DROP POLICY admin_staff_delete_events ON storage.objects");
    await expect(pg.exec(POLICIES)).rejects.toThrow(
      /must carry exactly[\s\S]*zz_stray/,
    );
    // the file's own drops and creates were undone: the delete policy is still missing
    expect(await names(pg)).toEqual([
      "admin_staff_update_events",
      "admin_staff_upload_events",
      "public_read_events",
      "zz_stray",
    ]);
    await pg.close();
  });

  /** The file with one policy's text changed, which must make its own assertion fail. */
  const mutated = (policy: string, change: (block: string) => string) =>
    POLICIES.split("CREATE POLICY ")
      .map((part) => (part.startsWith(`${policy} `) ? change(part) : part))
      .join("CREATE POLICY ");
  const ROLE_TEST = "public.get_user_role(auth.uid()) IN ('admin', 'staff')";
  /** `block` without the LAST occurrence of `text` (the WITH CHECK's, in an UPDATE policy). */
  const dropLast = (block: string, text: string) => {
    const at = block.lastIndexOf(text);
    return at === -1
      ? block
      : block.slice(0, at) + block.slice(at + text.length);
  };

  test("the assertion can fail: a write without the role test, with a third role, with an OR, or not bound to its bucket is refused and nothing is kept", async () => {
    const mutations: [string, string, (block: string) => string, RegExp][] = [
      [
        "an upload with no role test",
        "admin_staff_upload_events",
        (b) => b.replace(`\n    AND ${ROLE_TEST}`, ""),
        /admin_staff_upload_events/,
      ],
      [
        "a delete that lets a partner in",
        "admin_staff_delete_events",
        (b) =>
          b.replace(
            "IN ('admin', 'staff')",
            "IN ('admin', 'staff', 'partner')",
          ),
        /admin_staff_delete_events/,
      ],
      [
        "a delete that lets only staff in",
        "admin_staff_delete_events",
        (b) => b.replace("IN ('admin', 'staff')", "IN ('staff')"),
        /admin_staff_delete_events/,
      ],
      [
        "an upload where the role test is an OR",
        "admin_staff_upload_events",
        (b) => b.replace(`AND ${ROLE_TEST}`, `OR ${ROLE_TEST}`),
        /admin_staff_upload_events/,
      ],
      [
        "an upload that ORs everything open",
        "admin_staff_upload_events",
        (b) => b.replace(`AND ${ROLE_TEST}`, "OR true"),
        /admin_staff_upload_events/,
      ],
      [
        "an update whose WITH CHECK has no role test",
        "admin_staff_update_events",
        (b) => dropLast(b, `\n    AND ${ROLE_TEST}`),
        /admin_staff_update_events/,
      ],
      [
        "an update whose USING has no role test",
        "admin_staff_update_events",
        (b) => b.replace(`\n    AND ${ROLE_TEST}`, ""),
        /admin_staff_update_events/,
      ],
      [
        "an update whose WITH CHECK is not bound to the bucket",
        "admin_staff_update_events",
        (b) => dropLast(b, "bucket_id = 'events'\n    AND "),
        /admin_staff_update_events/,
      ],
      [
        "a delete for the public role",
        "admin_staff_delete_events",
        (b) => b.replace("TO authenticated", "TO public"),
        /not the command and roles[\s\S]*admin_staff_delete_events/,
      ],
      [
        "a policy for another command",
        "admin_staff_delete_events",
        (b) => b.replace("FOR DELETE", "FOR ALL"),
        /admin_staff_delete_events/,
      ],
      [
        "a read that is not bound to events",
        "public_read_events",
        (b) => b.replace("USING (bucket_id = 'events')", "USING (true)"),
        /not limited to bucket_id = 'events': public_read_events/,
      ],
      [
        "a read that is a restrictive policy",
        "public_read_events",
        (b) =>
          b.replace(
            "FOR SELECT TO public",
            "AS RESTRICTIVE FOR SELECT TO public",
          ),
        /not limited to bucket_id = 'events': public_read_events/,
      ],
    ];
    for (const [label, policy, change, message] of mutations) {
      const sql = mutated(policy, change);
      expect(sql, `${label}: the mutation changed the file`).not.toBe(POLICIES);
      const pg = await target();
      await expect(pg.exec(sql), label).rejects.toThrow(message);
      expect(await names(pg), `${label}: nothing is kept`).toEqual([]);
      await pg.close();
    }
  });

  test("the file as written passes its own assertion on a session whose search_path is empty, the other way pg_policies prints the role test", async () => {
    const pg = await target();
    await pg.exec(`SET search_path = ''; ${POLICIES}`);
    await pg.exec("RESET search_path");
    expect(await names(pg)).toEqual(POLICY_NAMES);
    await pg.close();
  });

  test("each policy equals the one read from the live database on 2026-12-02 (bucket became bucket_id), apart from the INTENDED difference: the writes also need the admin/staff role test (owner, 2026-12-04)", () => {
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
    // the intended difference, written once: the read is the live one as it was, a write is the live one AND the role test
    const rename = (name: string) =>
      name === "public_read_events"
        ? name
        : name.replace("authenticated_", "admin_staff_");
    const withRoleTest = (name: string, predicate: string | null) =>
      predicate === null
        ? null
        : name === "public_read_events"
          ? predicate
          : `${predicate} AND ${ROLE_TEST}`;
    const statements = POLICIES.split("\n")
      .filter((l) => !l.startsWith("--"))
      .join(" ")
      .split(";")
      .map((x) =>
        x.replace(/\s+/g, " ").replace(/\( /g, "(").replace(/ \)/g, ")").trim(),
      )
      .filter((x) => x.startsWith("CREATE POLICY"));
    expect(statements.length).toBe(live.length);
    for (const row of live) {
      const name = rename(row.policyname);
      const st = statements.find((x) =>
        x.startsWith(`CREATE POLICY ${name} ON storage.objects`),
      );
      expect(st, name).toBeDefined();
      expect(st).toContain(`FOR ${row.cmd} TO ${row.roles}`);
      const qual = withRoleTest(row.policyname, row.qual);
      const check = withRoleTest(row.policyname, row.check);
      if (qual) expect(st).toContain(`USING (${qual})`);
      else expect(st).not.toContain("USING");
      if (check) expect(st).toContain(`WITH CHECK (${check})`);
      else expect(st).not.toContain("WITH CHECK");
    }
    // and nothing else of the live set is carried over: no former name is created
    for (const old of FORMER_OPEN_NAMES) {
      expect(
        statements.some((x) => x.startsWith(`CREATE POLICY ${old} `)),
      ).toBe(false);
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
