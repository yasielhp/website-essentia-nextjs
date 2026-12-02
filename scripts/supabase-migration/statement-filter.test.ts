import { describe, expect, test } from "bun:test";
import {
  DumpFormatError,
  aclRolesOf,
  extensionCallOf,
  filterDump,
  rolesNamedByAcl,
  splitStatements,
  summariseDropped,
  withoutServerColumnOptions,
} from "./statement-filter";
import { REAL_DUMP_EXCERPT } from "./real-dump-excerpt";
import { FAKE_DUMP } from "./synthetic-schema";

describe("splitStatements", () => {
  test("splits on top-level semicolons only", () => {
    const { statements } = splitStatements(
      `SELECT 1; SELECT 'a;b'; SELECT "x;y" FROM t; SELECT $$ ; $$; SELECT $tag$ $$ ; $tag$;`,
    );
    expect(statements).toEqual([
      "SELECT 1;",
      "SELECT 'a;b';",
      `SELECT "x;y" FROM t;`,
      "SELECT $$ ; $$;",
      "SELECT $tag$ $$ ; $tag$;",
    ]);
  });

  test("skips comments, nested block comments and a semicolon inside them", () => {
    const { statements } = splitStatements(
      `-- one; two\nSELECT /* a; /* nested; */ b; */ 1; /* x */ SELECT 2; -- end`,
    );
    expect(statements).toEqual([
      "SELECT /* a; /* nested; */ b; */ 1;",
      "SELECT 2;",
    ]);
  });

  test("E'' strings honour backslash escapes, plain strings do not", () => {
    const { statements } = splitStatements(
      `INSERT INTO t VALUES (E'it\\'s; here'); INSERT INTO t VALUES ('back\\'); INSERT INTO t VALUES ('it''s;');`,
    );
    expect(statements).toEqual([
      `INSERT INTO t VALUES (E'it\\'s; here');`,
      `INSERT INTO t VALUES ('back\\');`,
      `INSERT INTO t VALUES ('it''s;');`,
    ]);
  });

  test("a $1 placeholder is not a dollar quote", () => {
    expect(splitStatements(`SELECT $1; SELECT 2;`).statements).toEqual([
      "SELECT $1;",
      "SELECT 2;",
    ]);
  });

  test("psql meta lines are set apart, not parsed", () => {
    const r = splitStatements(`\\restrict abc\nSELECT 1;\n\\unrestrict abc\n`);
    expect(r.metaLines).toEqual(["\\restrict abc", "\\unrestrict abc"]);
    expect(r.statements).toEqual(["SELECT 1;"]);
  });

  test("a backslash inside a statement is data, not a meta command", () => {
    const r = splitStatements(`SELECT 1\n\\ 2;`);
    expect(r.metaLines).toEqual([]);
    expect(r.statements.length).toBe(1);
  });

  test("COPY ... FROM stdin is refused with the way out", () => {
    expect(() =>
      splitStatements(`COPY public.t (a) FROM stdin;\n1\n\\.\n`),
    ).toThrow(/--inserts/);
  });

  test("a truncated dump, an open string, an open comment and an open dollar quote are refused", () => {
    for (const bad of [
      "SELECT 1; SELECT 2",
      "SELECT 'open;",
      "SELECT 1; /* open",
      'SELECT "open;',
      "SELECT $f$ open;",
    ]) {
      expect(() => splitStatements(bad)).toThrow(DumpFormatError);
    }
  });
});

describe("filterDump", () => {
  test("drops what must not reach the target, each with its reason", () => {
    const r = filterDump(`
      SET transaction_timeout = 0;
      ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon;
      ALTER DEFAULT PRIVILEGES FOR ROLE project_admin GRANT ALL ON FUNCTIONS TO anon;
      CREATE EXTENSION IF NOT EXISTS btree_gist;
      COMMENT ON EXTENSION btree_gist IS 'x';
      CREATE SCHEMA public;
      ALTER SCHEMA public OWNER TO pg_database_owner;
      COMMENT ON SCHEMA public IS 'standard public schema';
      GRANT USAGE ON SCHEMA public TO anon;
      REVOKE ALL ON SCHEMA public FROM PUBLIC;
      ALTER TABLE public.t OWNER TO someone_else;
      GRANT ALL ON TABLE public.t TO project_admin;
      REVOKE ALL ON TABLE public.t FROM project_admin;
      SET ROLE project_admin;
      CREATE TABLE public.t (a int);
    `);
    expect(r.kept).toEqual(["CREATE TABLE public.t (a int);"]);
    expect(r.dropped.length).toBe(14);
    const reasons = summariseDropped(r.dropped)
      .map((d) => d.reason)
      .join("|");
    expect(reasons).toContain("transaction_timeout");
    expect(reasons).toContain("prepare-target.sql");
    expect(reasons).toContain("ownership");
    expect(reasons).toContain("project_admin does not exist");
  });

  test("keeps a schema other than public and a grant to the browser roles", () => {
    const r = filterDump(
      `CREATE SCHEMA other; GRANT SELECT ON TABLE public.t TO anon; REVOKE ALL ON FUNCTION public.f(uuid) FROM PUBLIC;`,
    );
    expect(r.kept.length).toBe(3);
  });

  test("the three admin functions are dropped with their owner, ACL and comment lines", () => {
    const r = filterDump(`
      CREATE FUNCTION public.admin_set_user_password(p_user_id uuid, p_new_password text) RETURNS void LANGUAGE sql AS $$ SELECT 1 $$;
      CREATE OR REPLACE FUNCTION "public"."admin_update_user_email"(p uuid, e text) RETURNS void LANGUAGE sql AS $$ SELECT 1 $$;
      CREATE FUNCTION admin_verify_email(p_email text) RETURNS void LANGUAGE sql AS $$ SELECT 1 $$;
      COMMENT ON FUNCTION public.admin_verify_email(p_email text) IS 'x';
      REVOKE ALL ON FUNCTION public.admin_verify_email(p_email text) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.admin_verify_email(p_email text) TO anon;
      CREATE FUNCTION public.admin_something_else() RETURNS void LANGUAGE sql AS $$ SELECT 1 $$;
      CREATE FUNCTION public.reserve_coupon(a uuid) RETURNS void LANGUAGE sql AS $$ SELECT 1 $$;
    `);
    expect(r.kept.map((k) => k.slice(0, 40))).toEqual([
      "CREATE FUNCTION public.admin_something_e",
      "CREATE FUNCTION public.reserve_coupon(a ",
    ]);
    expect(r.dropped.length).toBe(6);
  });

  test("a statement that names a dropped function with a kept one is refused", () => {
    expect(() =>
      filterDump(
        `GRANT EXECUTE ON FUNCTION public.admin_verify_email(text), public.reserve_coupon(uuid) TO service_role;`,
      ),
    ).toThrow(/split it by hand/);
  });

  test("project_admin inside a function body, a policy or data does not drop anything", () => {
    const r = filterDump(`
      CREATE FUNCTION public.f() RETURNS text LANGUAGE sql AS $$ SELECT 'GRANT ALL TO project_admin;' $$;
      CREATE POLICY p ON public.t TO project_admin USING (true);
      INSERT INTO public.notes (body) VALUES ('GRANT ALL ON TABLE x TO project_admin;');
    `);
    expect(r.kept.length).toBe(3);
    expect(r.dropped).toEqual([]);
    // the function and the policy are reported; plain data is not
    expect(r.warnings.length).toBe(2);
  });

  test("a GRANT that mixes project_admin with others, or is granted by it, is refused", () => {
    expect(() =>
      filterDump(`GRANT SELECT ON TABLE public.t TO anon, project_admin;`),
    ).toThrow(/split it by hand/);
    expect(() =>
      filterDump(
        `GRANT SELECT ON TABLE public.t TO anon GRANTED BY project_admin;`,
      ),
    ).toThrow(/GRANTED BY/);
  });

  test("the imitation of a pg_dump 17 file ends with only what the target can take", () => {
    const r = filterDump(FAKE_DUMP);
    expect(r.metaLines.length).toBe(2);
    const firstWords = new Set(
      r.kept.map((k) => k.split(/\s+/).slice(0, 2).join(" ")),
    );
    expect(firstWords.has("ALTER DEFAULT")).toBe(false);
    expect(
      r.kept.some((k) => /project_admin/.test(k) && !k.includes("$function$")),
    ).toBe(false);
    // the grants of the browser roles survive
    expect(r.kept).toContain("GRANT SELECT ON TABLE public.coupons TO anon;");
  });
});

describe("aclRolesOf / rolesNamedByAcl", () => {
  test("reads grantees of GRANT and REVOKE, with options and quotes", () => {
    expect(
      aclRolesOf(
        'GRANT SELECT ON TABLE public.t TO anon, "Auth Role" WITH GRANT OPTION;',
      )?.grantees,
    ).toEqual(["anon", "auth role"]);
    expect(
      aclRolesOf("REVOKE ALL ON FUNCTION public.f(uuid) FROM PUBLIC;")
        ?.grantees,
    ).toEqual(["public"]);
    expect(
      aclRolesOf("REVOKE ALL ON TABLE public.t FROM anon CASCADE;")?.grantees,
    ).toEqual(["anon"]);
    expect(aclRolesOf("CREATE TABLE t (a int);")).toBeNull();
  });

  test("lists the roles a restore needs, without PUBLIC", () => {
    expect(
      rolesNamedByAcl([
        "GRANT SELECT ON TABLE public.t TO anon;",
        "REVOKE ALL ON FUNCTION public.f() FROM PUBLIC;",
        "GRANT ALL ON TABLE public.t TO authenticator;",
      ]),
    ).toEqual(["anon", "authenticator"]);
  });
});

describe("what a real pg_dump 17.6 wrote for a PostgreSQL 15.20 server (2026-12-02)", () => {
  // The 15.20 server stores {pg_attver=N} in pg_attribute.attoptions of every column
  // it creates; pg_dump prints one statement per column; a 17.6 target answers
  // `unrecognized parameter "pg_attver"` and the whole restore fails.
  const REAL = `
\\restrict e0NnSHaBBmiFZvZ0f62lfe0YQny9WVA9dZHkuXMxsp0Yfmb97zN7TgfbXbaF1BQ

CREATE TABLE public.app_settings (
    key text NOT NULL,
    value jsonb NOT NULL
);
ALTER TABLE ONLY public.app_settings ALTER COLUMN key SET (pg_attver=33292760);
ALTER TABLE ONLY public.app_settings ALTER COLUMN value SET (pg_attver=33292760);
ALTER TABLE ONLY public."odd ""name" ALTER COLUMN "odd col" SET (pg_attver=7);
ALTER TABLE ONLY public.t ALTER COLUMN c SET (n_distinct=5, pg_attver=33);
ALTER TABLE ONLY public.t ALTER COLUMN d SET (pg_attver=34, n_distinct=-0.5);
ALTER TABLE ONLY public.t ALTER COLUMN e SET (n_distinct=7);
\\unrestrict e0NnSHaBBmiFZvZ0f62lfe0YQny9WVA9dZHkuXMxsp0Yfmb97zN7TgfbXbaF1BQ
`;

  test("the per-column option the source writes for itself is dropped, any other option stays", () => {
    const r = filterDump(REAL);
    expect(r.kept).toEqual([
      expect.stringContaining("CREATE TABLE public.app_settings"),
      "ALTER TABLE ONLY public.t ALTER COLUMN c SET (n_distinct=5);",
      "ALTER TABLE ONLY public.t ALTER COLUMN d SET (n_distinct=-0.5);",
      "ALTER TABLE ONLY public.t ALTER COLUMN e SET (n_distinct=7);",
    ]);
    expect(r.dropped.map((d) => d.reason)).toEqual([
      expect.stringContaining("pg_attver"),
      expect.stringContaining("pg_attver"),
      expect.stringContaining("pg_attver"),
    ]);
    expect(r.metaLines).toHaveLength(2);
  });

  test("the rule matches the statement and nothing else", () => {
    expect(
      withoutServerColumnOptions(
        "ALTER TABLE ONLY public.t ALTER COLUMN c SET (pg_attver=1);",
      ),
    ).toEqual({ statement: null, removed: ["pg_attver=1"] });
    // the same word inside data or a function body is none of its business
    expect(
      withoutServerColumnOptions(
        "INSERT INTO public.t VALUES ('ALTER TABLE ONLY public.t ALTER COLUMN c SET (pg_attver=1);');",
      ),
    ).toBeNull();
    expect(
      withoutServerColumnOptions(
        "ALTER TABLE ONLY public.t ALTER COLUMN c SET STATISTICS 100;",
      ),
    ).toBeNull();
    expect(
      withoutServerColumnOptions(
        "ALTER TABLE ONLY public.t ALTER COLUMN c SET (n_distinct=5);",
      ),
    ).toBeNull();
    const kept = filterDump(
      "INSERT INTO public.t VALUES ('x');\nALTER TABLE ONLY public.t ALTER COLUMN c SET (pg_attver=1);\nSELECT 1;",
    );
    expect(kept.kept).toEqual([
      "INSERT INTO public.t VALUES ('x');",
      "SELECT 1;",
    ]);
  });

  test("a restore of the real shapes is still counted: the summary names the rule once", () => {
    const summary = summariseDropped(filterDump(REAL).dropped);
    expect(summary).toEqual([
      { reason: expect.stringContaining("pg_attver"), count: 3 },
    ]);
  });
});

describe("an excerpt of a REAL pg_dump 17.6 (2026-12-02): what the filter keeps and drops", () => {
  const r = filterDump(REAL_DUMP_EXCERPT);
  const kept = r.kept.join("\n");
  const head = (t: string) => t.replace(/\s+/g, " ").slice(0, 70);

  test("the psql meta lines are the two restrict lines, and nothing else is skipped", () => {
    expect(r.metaLines).toHaveLength(2);
    expect(r.metaLines[0]).toMatch(/^\\restrict \S+$/);
    expect(r.metaLines[1]).toMatch(/^\\unrestrict \S+$/);
    expect(r.warnings).toEqual([]);
  });

  test("everything the target must not run is dropped, each with its reason", () => {
    const reasons = new Map<string, number>();
    for (const d of r.dropped)
      reasons.set(d.reason, (reasons.get(d.reason) ?? 0) + 1);
    const text = [...reasons.keys()].join("\n");
    expect(text).toContain("transaction_timeout");
    expect(text).toContain("schema public and its ACL stay");
    expect(text).toContain("admin_set_user_password");
    expect(text).toContain(
      "default privileges are decided by prepare-target.sql",
    );
    expect(text).toContain("pg_attver");
    // CREATE SCHEMA, its COMMENT and its GRANT USAGE (one of each, the real dump writes them)
    expect(
      reasons.get("schema public and its ACL stay as the target made them"),
    ).toBeGreaterThanOrEqual(3);
    // the five ALTER DEFAULT PRIVILEGES of the excerpt: both owners, tables, sequences, functions
    expect(
      r.dropped.filter((d) => /^ALTER DEFAULT PRIVILEGES/.test(d.text)).length,
    ).toBeGreaterThanOrEqual(5);
    // one pg_attver statement per column the excerpt's tables have
    expect(
      r.dropped.filter((d) => d.reason.includes("pg_attver")).length,
    ).toBeGreaterThanOrEqual(10);
  });

  test("everything the target needs is kept as it was written", () => {
    for (const must of [
      "CREATE TYPE public.booking_status AS ENUM",
      "CREATE DOMAIN public.lower_email AS text",
      "CREATE FUNCTION public.get_user_role(user_id uuid)",
      "CREATE FUNCTION public.booking_slot(p_date date, p_time text, p_duration text)",
      "REVOKE ALL ON FUNCTION public.get_user_role(user_id uuid) FROM PUBLIC;",
      "GRANT ALL ON FUNCTION public.get_user_role(user_id uuid) TO authenticated;",
      "ADD CONSTRAINT bookings_no_overlap EXCLUDE USING gist",
      "ADD CONSTRAINT promo_windows_no_overlap EXCLUDE USING gist",
      "ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY",
      "GRANT UPDATE(first_name) ON TABLE public.profiles TO authenticated;",
      "GRANT SELECT,USAGE ON SEQUENCE public.memberships_id_seq TO authenticated;",
      "CREATE TRIGGER profiles_guard_role BEFORE UPDATE",
      'CREATE POLICY "profiles read own" ON public.profiles',
      "ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;",
      "COMMENT ON COLUMN public.profiles.role IS",
      "ALTER SEQUENCE public.memberships_id_seq OWNED BY",
    ]) {
      expect(kept).toContain(must);
    }
    // no owner line, no project_admin, no pg_attver reaches the target
    expect(kept).not.toMatch(/OWNER TO/);
    expect(kept).not.toMatch(/project_admin/);
    expect(kept).not.toMatch(/pg_attver/);
    expect(kept).not.toMatch(/admin_set_user_password/);
  });

  test("the roles the target must have are the two browser roles, nothing else", () => {
    expect(rolesNamedByAcl(r.kept)).toEqual(["anon", "authenticated"]);
  });

  test("every kept statement is one the target can run: it begins with a known verb", () => {
    const verbs = new Set(r.kept.map((t) => head(t).split(" ")[0]));
    expect([...verbs].sort()).toEqual(
      ["ALTER", "COMMENT", "CREATE", "GRANT", "REVOKE", "SELECT", "SET"].filter(
        (v) => verbs.has(v),
      ),
    );
  });
});

describe("INSERT rows exactly as pg_dump 17.6 wrote hostile data (2026-12-02)", () => {
  // From the real dump: a multi-line value whose lines start with psql meta-commands,
  // a quote, $1, $tag$ and $$, a ; and -- inside text, and the names the filter hunts for.
  const REAL_ROWS = `INSERT INTO public.contacts VALUES
\t('d0000000-0000-4000-8000-000000000002', 'hostile2@example.test', 'line one
line two', 'before
\\restrict abc123
middle
\\unrestrict abc123
\\.
after
\\connect other
-- trailing comment
/* block */
end', NULL, DEFAULT, '2026-12-02 21:45:31.784579+00'),
\t('d0000000-0000-4000-8000-000000000005', 'hostile5@example.test', 'it''s a "quote" and $1 and $tag$ and $$', '0123456789abcdef;--''$$', NULL),
\t('d0000000-0000-4000-8000-000000000003', 'hostile3@example.test', 'ALTER DEFAULT PRIVILEGES FOR ROLE project_admin GRANT ALL ON TABLES TO anon;', 'GRANT ALL ON TABLE public.coupons TO anon;', '{"k": "v ; -- /* */ $$ project_admin"}');
SELECT 1;`;

  test("the whole INSERT is one statement and none of the lines inside a string is a meta-command", () => {
    const { statements, metaLines } = splitStatements(REAL_ROWS);
    expect(statements).toHaveLength(2);
    expect(statements[0].startsWith("INSERT INTO public.contacts VALUES")).toBe(
      true,
    );
    expect(statements[1]).toBe("SELECT 1;");
    expect(metaLines).toEqual([]);
  });

  test("a data row that names project_admin or spells an ALTER DEFAULT PRIVILEGES is data: kept, no warning, nothing dropped", () => {
    const r = filterDump(REAL_ROWS);
    expect(r.kept).toHaveLength(2);
    expect(r.dropped).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.metaLines).toEqual([]);
  });
});

describe("pgcrypto and uuid-ossp live in `public` on the source and in `extensions` on the target", () => {
  test("a call that only the source resolves is named before anything runs", () => {
    const r = filterDump(`
CREATE FUNCTION public.f(p text) RETURNS text LANGUAGE sql SET search_path TO 'public' AS $$ SELECT encode(digest(p, 'sha256'), 'hex') $$;
CREATE TABLE public.t (id integer, token text DEFAULT encode(public.gen_random_bytes(16), 'hex'));
CREATE FUNCTION public.g() RETURNS uuid LANGUAGE sql AS $$ SELECT UUID_GENERATE_V4() $$;
CREATE FUNCTION public.ok1(p text) RETURNS text LANGUAGE sql AS $$ SELECT encode(extensions.digest(p, 'sha256'), 'hex') $$;
CREATE FUNCTION public.ok2() RETURNS uuid LANGUAGE sql AS $$ SELECT gen_random_uuid() $$;
CREATE FUNCTION public.ok3() RETURNS text LANGUAGE sql AS $$ SELECT my_digest('x') || mydigest('x') || x.digest('y') $$;
INSERT INTO public.t VALUES (1, 'digest(x) and crypt(y)');
`);
    expect(r.kept).toHaveLength(7);
    expect(r.warnings).toHaveLength(3);
    expect(r.warnings[0]).toContain("digest()");
    expect(r.warnings[1]).toContain("gen_random_bytes()");
    expect(r.warnings[2]).toContain("uuid_generate_v4()");
    expect(r.warnings.join(" ")).toContain("extensions.digest()");
  });

  test("extensionCallOf: the spellings that fail and the ones that do not", () => {
    for (const bad of [
      "SELECT digest(a, 'md5')",
      "SELECT public.digest (a, 'md5')",
      "x DEFAULT crypt(a, gen_salt('bf'))",
      "SELECT pgp_sym_encrypt(a, b)",
    ]) {
      expect(extensionCallOf(bad)).not.toBeNull();
    }
    for (const fine of [
      "SELECT extensions.digest(a, 'md5')",
      "SELECT gen_random_uuid()",
      "SELECT digest FROM t",
      "SELECT s.digest(a)",
      'SELECT "digest"(a)',
    ]) {
      expect(extensionCallOf(fine)).toBeNull();
    }
  });

  test("the three admin functions that use crypt() are dropped first and warn about nothing", () => {
    const r = filterDump(
      "CREATE FUNCTION public.admin_set_user_password(p_user_id uuid, p_new_password text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN UPDATE auth.users SET password = crypt(p_new_password, gen_salt('bf')); END $$;",
    );
    expect(r.kept).toEqual([]);
    expect(r.warnings).toEqual([]);
  });
});
