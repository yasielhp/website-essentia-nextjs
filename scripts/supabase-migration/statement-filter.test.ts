import { describe, expect, test } from "bun:test";
import {
  DumpFormatError,
  aclRolesOf,
  filterDump,
  rolesNamedByAcl,
  splitStatements,
  summariseDropped,
} from "./statement-filter";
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
