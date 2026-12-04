import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readOnlyGuard } from "./db";
import {
  collectCatalog,
  diffCatalogs,
  formatReport,
  hostScanDifferences,
  scanHost,
  type Catalog,
} from "./parity-lib";
import {
  OPEN_DEFAULT_ACL_SQL,
  WIPE_PUBLIC_SQL,
  blockers,
  preflight,
  readIdentity,
  runRestore,
} from "./restore-lib";
import { filterDump, rolesNamedByAcl } from "./statement-filter";
import { FAKE_DUMP, SOURCE_OBJECTS_SQL } from "./synthetic-schema";
import {
  SOURCE_BASE_SQL,
  SUPABASE_FRESH_SQL,
  USER_A,
  USER_B,
  newPglite,
  pgliteDb,
  userSeedSql,
} from "./test-helpers";

/**
 * The whole restore path on PGlite: two separate in-memory Postgres clusters
 * (a source that imitates Insforge, a target that imitates a fresh Supabase with
 * its OPEN default privileges), then prepare-target.sql, the statement filter,
 * the restore with its grants, and the parity check.
 *
 * What it proves: after the restore the target has the SAME privileges, RLS,
 * policies, constraints (both exclusion constraints), indexes, triggers and
 * function bodies as the source, apart from the allow-listed differences; a
 * table created AFTER prepare-target.sql has nothing for anon/authenticated; and
 * parity turns red for each injected difference.
 *
 * What it cannot show: a real Supabase's default ACL owners and GoTrue, the real
 * pg_dump output (the dump here is a hand-written imitation), PostgreSQL 15 vs
 * PGlite's newer server, and Bun.SQL's wire behaviour.
 */
const PREPARE = readFileSync(
  join(import.meta.dir, "prepare-target.sql"),
  "utf8",
);
const STORAGE_POLICIES = readFileSync(
  join(import.meta.dir, "storage-policies.sql"),
  "utf8",
);

let source: PGlite;
let target: PGlite;
const tgt = () => pgliteDb(target);

async function catalogOf(pg: PGlite, content = false): Promise<Catalog> {
  return pgliteDb(pg).readOnly((tx) =>
    collectCatalog(readOnlyGuard(tx), { content }),
  );
}

async function canAs(
  role: string,
  sql: string,
  pg: PGlite = target,
): Promise<boolean> {
  await pg.exec(`SET ROLE ${role}`);
  try {
    await pg.exec(sql);
    return true;
  } catch {
    return false;
  } finally {
    await pg.exec("RESET ROLE");
  }
}

beforeAll(async () => {
  source = newPglite();
  target = newPglite();
  await source.exec(SOURCE_BASE_SQL);
  await source.exec(userSeedSql);
  await source.exec(SOURCE_OBJECTS_SQL);
  await target.exec(SUPABASE_FRESH_SQL);
}, 60_000);

afterAll(async () => {
  await source.close();
  await target.close();
});

describe("the hazard is real before prepare-target.sql", () => {
  test("a table created on a fresh Supabase is born open to anon and authenticated", async () => {
    await target.exec("CREATE TABLE public.probe_before (id int)");
    const rows = (
      await target.query<{ grantee: string }>(
        `SELECT DISTINCT pg_get_userbyid(x.grantee) AS grantee
         FROM pg_class c, aclexplode(c.relacl) x WHERE c.relname = 'probe_before'`,
      )
    ).rows.map((r) => r.grantee);
    expect(rows).toContain("anon");
    expect(rows).toContain("authenticated");
    await target.exec("DROP TABLE public.probe_before");
  });

  test("a function created on a fresh Supabase can be called by anon (PUBLIC's built-in EXECUTE)", async () => {
    await target.exec(
      "CREATE FUNCTION public.probe_fn_before() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$",
    );
    expect(await canAs("anon", "SELECT public.probe_fn_before()")).toBe(true);
    await target.exec("DROP FUNCTION public.probe_fn_before()");
  });

  test("the preflight refuses a target whose defaults are still open", async () => {
    const pre = await preflight(tgt(), []);
    expect(pre.openDefaults.length).toBeGreaterThan(0);
    expect(
      blockers(pre, {
        wipe: false,
        confirm: null,
        allowEmptyUsers: true,
        allowDataLoss: false,
      }).join(" "),
    ).toContain("default privileges still open");
  });
});

describe("prepare-target.sql", () => {
  test("closes every default ACL for anon and authenticated, schema-wide and global", async () => {
    await target.exec(PREPARE);
    expect((await target.query(OPEN_DEFAULT_ACL_SQL)).rows).toEqual([]);
  });

  test("can be run twice", async () => {
    await target.exec(PREPARE);
    expect((await target.query(OPEN_DEFAULT_ACL_SQL)).rows).toEqual([]);
  });

  test("a table, a sequence and a function created AFTER it have nothing for anon/authenticated", async () => {
    for (const owner of ["postgres", "supabase_admin"]) {
      const t = `probe_after_${owner}`;
      await target.exec(`SET ROLE ${owner}`);
      await target.exec(
        `CREATE TABLE public.${t} (id serial PRIMARY KEY);
         CREATE FUNCTION public.${t}_fn() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;`,
      );
      await target.exec("RESET ROLE");
      const acl = (
        await target.query<{ name: string; grantee: string }>(
          `SELECT c.relname AS name, pg_get_userbyid(x.grantee) AS grantee
           FROM pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
           WHERE c.relname = '${t}'
           UNION ALL
           SELECT c.relname, pg_get_userbyid(x.grantee)
           FROM pg_class c, aclexplode(coalesce(c.relacl, acldefault('s', c.relowner))) x
           WHERE c.relname = '${t}_id_seq'`,
        )
      ).rows;
      const grantees = new Set(acl.map((r) => r.grantee));
      expect(grantees.has("anon")).toBe(false);
      expect(grantees.has("authenticated")).toBe(false);
      expect(await canAs("anon", `SELECT * FROM public.${t}`)).toBe(false);
      expect(
        await canAs("authenticated", `INSERT INTO public.${t} DEFAULT VALUES`),
      ).toBe(false);
      const fnAcl = (
        await target.query<{ grantee: string }>(
          `SELECT pg_get_userbyid(x.grantee) AS grantee
           FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
           WHERE p.proname = '${t}_fn'`,
        )
      ).rows.map((r) => r.grantee);
      expect(fnAcl).not.toContain("anon");
      expect(fnAcl).not.toContain("authenticated");
      // PUBLIC is not a role name: the privilege itself is asked, for both roles
      expect(
        (
          await target.query<{ a: boolean; b: boolean }>(
            `SELECT has_function_privilege('anon', p.oid, 'EXECUTE') AS a,
                    has_function_privilege('authenticated', p.oid, 'EXECUTE') AS b
             FROM pg_proc p WHERE p.proname = '${t}_fn'`,
          )
        ).rows,
      ).toEqual([{ a: false, b: false }]);
      expect(await canAs("anon", `SELECT public.${t}_fn()`)).toBe(false);
      expect(await canAs("authenticated", `SELECT public.${t}_fn()`)).toBe(
        false,
      );
      await target.exec(
        `DROP TABLE public.${t}; DROP FUNCTION public.${t}_fn()`,
      );
    }
  });

  test("raises, and so rolls back, when a default stays open (a role it is not allowed to alter)", async () => {
    const t3 = newPglite();
    await t3.exec(SUPABASE_FRESH_SQL);
    // a non-superuser connection that is not a member of supabase_admin cannot close its default
    await t3.exec(
      `CREATE EXTENSION btree_gist WITH SCHEMA extensions;
       CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
       CREATE ROLE limited LOGIN; GRANT CREATE ON DATABASE postgres TO limited; GRANT CREATE, USAGE ON SCHEMA extensions TO limited; GRANT CREATE, USAGE ON SCHEMA public TO limited;
       ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin GRANT ALL ON TABLES TO anon;`,
    );
    await t3.exec("SET ROLE limited");
    let failure = "";
    try {
      await t3.exec(PREPARE);
    } catch (error) {
      failure = (error as Error).message;
    }
    await t3.exec("RESET ROLE");
    expect(failure).toContain("default privileges still open");
    expect(failure).toContain("supabase_admin");
    await t3.close();
  });
});

describe("restore", () => {
  const filtered = filterDump(FAKE_DUMP);

  test("the filter keeps the schema and drops the owners, the admin functions and the defaults", () => {
    const text = filtered.kept.join("\n");
    expect(text).not.toMatch(/OWNER TO/);
    expect(text).not.toMatch(/ALTER DEFAULT PRIVILEGES/);
    expect(text).not.toMatch(/CREATE SCHEMA/);
    expect(text).not.toMatch(/transaction_timeout/);
    expect(text).not.toMatch(
      /admin_(set_user_password|update_user_email|verify_email)/,
    );
    expect(text).toContain("CREATE FUNCTION public.reserve_coupon");
    expect(text).toContain("bookings_no_overlap");
    expect(text).toContain("promo_windows_no_overlap");
    expect(filtered.metaLines).toEqual([
      "\\restrict Zk3Qh8vWm1",
      "\\unrestrict Zk3Qh8vWm1",
    ]);
    expect(rolesNamedByAcl(filtered.kept)).toEqual(["anon", "authenticated"]);
  });

  test("refuses to start while auth.users is empty (20 foreign keys point at it)", async () => {
    const pre = await preflight(tgt(), rolesNamedByAcl(filtered.kept));
    const stop = blockers(pre, {
      wipe: false,
      confirm: null,
      allowEmptyUsers: false,
      allowDataLoss: false,
    });
    expect(stop.join(" ")).toContain("auth.users is empty");
  });

  test("restores, and service_role ends with everything", async () => {
    await target.exec(userSeedSql);
    const pre = await preflight(tgt(), rolesNamedByAcl(filtered.kept));
    expect(
      blockers(pre, {
        wipe: false,
        confirm: null,
        allowEmptyUsers: false,
        allowDataLoss: false,
      }),
    ).toEqual([]);
    const result = await runRestore(tgt(), filtered.kept, { wipe: false });
    expect(result.statements).toBe(filtered.kept.length);
    expect(
      await canAs(
        "service_role",
        "SELECT public.reserve_coupon(gen_random_uuid(), 5)",
      ),
    ).toBe(true);
    expect(
      await canAs(
        "service_role",
        "SELECT public.release_coupon_use(gen_random_uuid())",
      ),
    ).toBe(true);
    expect(
      await canAs(
        "service_role",
        "INSERT INTO public.coupons (code) VALUES ('X1')",
      ),
    ).toBe(true);
    await target.exec("DELETE FROM public.coupons WHERE code = 'X1'");
  });

  test("the closed tables stay closed and the open one stays as it was", async () => {
    expect(
      await canAs("anon", "INSERT INTO public.coupons (code) VALUES ('NOPE')"),
    ).toBe(false);
    expect(
      await canAs(
        "anon",
        "INSERT INTO public.bookings (slot) VALUES ('[2027-01-01,2027-01-02)')",
      ),
    ).toBe(false);
    expect(
      await canAs(
        "authenticated",
        "UPDATE public.promo_windows SET enabled = false",
      ),
    ).toBe(false);
    expect(
      await canAs("anon", "SELECT public.reserve_coupon(gen_random_uuid(), 1)"),
    ).toBe(false);
    expect(
      await canAs(
        "authenticated",
        "SELECT public.release_coupon_use(gen_random_uuid())",
      ),
    ).toBe(false);
    // left open on the source on purpose, so open here too
    expect(
      await canAs(
        "anon",
        "INSERT INTO public.newsletter_open (id, email) VALUES (99, 'x@example.test')",
      ),
    ).toBe(true);
    await target.exec("DELETE FROM public.newsletter_open WHERE id = 99");
    // RLS with no policy: anon reads nothing from coupons even with SELECT granted
    await target.exec("SET ROLE anon");
    const visible = (await target.query("SELECT * FROM public.coupons")).rows;
    await target.exec("RESET ROLE");
    expect(visible).toEqual([]);
  });

  test("the policy that calls get_user_role works through its explicit grant to authenticated", async () => {
    let rows: unknown[] = [];
    try {
      await target.exec(
        `SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub', '${USER_A}', false)`,
      );
      rows = (await target.query("SELECT id FROM public.bookings")).rows;
    } finally {
      await target.exec("RESET ROLE");
    }
    expect(rows.length).toBe(2);
  });

  test("the three admin functions are gone and the constraints are in", async () => {
    const names = (
      await target.query<{ proname: string }>(
        "SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace",
      )
    ).rows.map((r) => r.proname);
    expect(names).not.toContain("admin_set_user_password");
    expect(names).toContain("reserve_coupon");
    // the exclusion constraint still bites
    await expect(
      target.exec(
        `INSERT INTO public.bookings (staff_id, slot, status) VALUES ('${USER_A}', '[2026-12-01 10:30+00,2026-12-01 10:45+00)', 'confirmed')`,
      ),
    ).rejects.toThrow();
  });

  test("the functions that have no ACL on the source are born the same way on the target (PUBLIC EXECUTE), the explicit ones as dumped", async () => {
    // booking_slot and touch_updated_at carry no ACL on the source: PUBLIC executes them.
    for (const fn of ["booking_slot", "touch_updated_at"]) {
      for (const pg of [source, target]) {
        const acl = (
          await pg.query<{ grantee: string }>(
            `SELECT CASE x.grantee WHEN 0 THEN 'PUBLIC' ELSE pg_get_userbyid(x.grantee) END AS grantee
             FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
             WHERE p.proname = '${fn}' ORDER BY 1`,
          )
        ).rows.map((r) => r.grantee);
        expect(
          acl,
          `${fn} on ${pg === source ? "source" : "target"}`,
        ).toContain("PUBLIC");
      }
    }
    expect(
      await canAs("anon", "SELECT public.booking_slot(now()::date, 'a', 'b')"),
    ).toBe(true);
    // get_user_role has an explicit ACL (authenticated only): the dump's word wins
    expect(
      await canAs("anon", `SELECT public.get_user_role('${USER_A}')`),
    ).toBe(false);
    expect(
      await canAs("authenticated", `SELECT public.get_user_role('${USER_A}')`),
    ).toBe(true);
  });

  test("after the restore the default for a NEW function is closed again (the dump's temporary opening is gone)", async () => {
    expect((await target.query(OPEN_DEFAULT_ACL_SQL)).rows).toEqual([]);
    await target.exec(
      "CREATE FUNCTION public.probe_after_restore() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$",
    );
    try {
      expect(await canAs("anon", "SELECT public.probe_after_restore()")).toBe(
        false,
      );
      expect(
        await canAs("authenticated", "SELECT public.probe_after_restore()"),
      ).toBe(false);
    } finally {
      await target.exec("DROP FUNCTION public.probe_after_restore()");
    }
  });

  test("storage-policies.sql sets the four policies and its own assertion passes", async () => {
    await target.exec(STORAGE_POLICIES);
    const cat = await catalogOf(target);
    expect(cat.storageObjects?.rls).toBe(true);
    expect(cat.storageObjects?.policies.map((p) => p.name)).toEqual([
      "admin_staff_delete_events",
      "admin_staff_update_events",
      "admin_staff_upload_events",
      "public_read_events",
    ]);
  });

  test("a refused statement rolls everything back and names the statement", async () => {
    const t = newPglite();
    await t.exec(SUPABASE_FRESH_SQL);
    await t.exec(PREPARE);
    await t.exec(userSeedSql);
    await expect(
      runRestore(
        pgliteDb(t),
        [
          "CREATE TABLE public.half (id int);",
          "CREATE TABLE public.half (id int);",
        ],
        { wipe: false },
      ),
    ).rejects.toThrow(/statement 2 of 2 failed/);
    const left = (
      await t.query("SELECT 1 FROM pg_class WHERE relname = 'half'")
    ).rows;
    expect(left).toEqual([]);
    await t.close();
  });
});

describe("parity", () => {
  test("is green when equal, with the expected differences listed as allowed", async () => {
    const report = diffCatalogs(
      await catalogOf(source, true),
      await catalogOf(target, true),
    );
    expect(report.differences, formatReport(report)).toEqual([]);
    expect(report.ok).toBe(true);
    const allowed = report.allowed
      .map((a) => `${a.category}: ${a.key}`)
      .join("\n");
    expect(allowed).toContain("admin_set_user_password");
    expect(allowed).toContain("admin_update_user_email");
    expect(allowed).toContain("admin_verify_email");
    expect(allowed).toContain("project_admin");
    expect(allowed).toContain("supabase_admin");
    // the dropped admin functions are the only functions missing on the target
    expect(
      report.allowed.filter((a) => a.category === "functions").length,
    ).toBe(3);
  });

  test("the catalog really contains what parity is about", async () => {
    const cat = await catalogOf(target);
    const defs = cat.constraints.map((c) => c.definition).join("\n");
    expect(defs).toContain(
      "EXCLUDE USING gist (staff_id WITH =, slot WITH &&)",
    );
    expect(defs).toContain("tstzrange(COALESCE(starts_at");
    expect(cat.columns.find((c) => c.name === "tags")?.type).toBe("text[]");
    expect(cat.rowCounts).toMatchObject({
      coupons: "2",
      bookings: "2",
      promo_windows: "2",
    });
    expect(cat.tables.find((t) => t.name === "coupons")?.rls).toBe(true);
  });

  async function inject(
    changeSql: string,
    revertSql: string,
    expectCategory: string,
    expectSeverity?: "critical" | "error",
  ) {
    await target.exec(changeSql);
    try {
      const report = diffCatalogs(
        await catalogOf(source),
        await catalogOf(target),
      );
      expect(report.ok, `expected ${expectCategory} to fail`).toBe(false);
      const hit = report.differences.find(
        (d) =>
          d.category === expectCategory &&
          (!expectSeverity || d.severity === expectSeverity),
      );
      expect(hit, formatReport(report)).toBeDefined();
      return report;
    } finally {
      await target.exec(revertSql);
    }
  }

  test("a re-opened table grant is critical", async () => {
    const report = await inject(
      "GRANT INSERT ON public.coupons TO anon",
      "REVOKE INSERT ON public.coupons FROM anon",
      "table privileges",
      "critical",
    );
    expect(report.differences[0].key).toBe("table coupons | anon | INSERT");
  });

  test("a grant to PUBLIC is critical", async () => {
    await inject(
      "GRANT SELECT ON public.promo_windows TO PUBLIC",
      "REVOKE SELECT ON public.promo_windows FROM PUBLIC",
      "table privileges",
      "critical",
    );
  });

  test("a function made executable by the browser is critical", async () => {
    await inject(
      "GRANT EXECUTE ON FUNCTION public.reserve_coupon(uuid, integer) TO anon",
      "REVOKE EXECUTE ON FUNCTION public.reserve_coupon(uuid, integer) FROM anon",
      "function privileges",
      "critical",
    );
  });

  test("a function that lost its PUBLIC EXECUTE is reported", async () => {
    await inject(
      "REVOKE EXECUTE ON FUNCTION public.touch_updated_at() FROM PUBLIC",
      "GRANT EXECUTE ON FUNCTION public.touch_updated_at() TO PUBLIC",
      "function privileges",
      "error",
    );
  });

  test("a column privilege that differs is reported", async () => {
    await inject(
      "GRANT UPDATE (name) ON public.coupons TO authenticated",
      "REVOKE UPDATE (name) ON public.coupons FROM authenticated",
      "column privileges",
      "critical",
    );
  });

  test("service_role missing a grant is reported", async () => {
    await inject(
      "REVOKE DELETE ON public.coupons FROM service_role",
      "GRANT DELETE ON public.coupons TO service_role",
      "table privileges",
      "error",
    );
  });

  test("a missing policy is reported", async () => {
    await inject(
      "DROP POLICY bookings_read ON public.bookings",
      `CREATE POLICY bookings_read ON public.bookings FOR SELECT TO authenticated USING (((public.get_user_role(auth.uid()) = 'admin'::text) OR (created_by = auth.uid())))`,
      "policies",
    );
  });

  test("RLS turned off is reported", async () => {
    await inject(
      "ALTER TABLE public.coupons DISABLE ROW LEVEL SECURITY",
      "ALTER TABLE public.coupons ENABLE ROW LEVEL SECURITY",
      "tables",
    );
  });

  test("a changed function body is reported by its md5", async () => {
    const report = await inject(
      `CREATE OR REPLACE FUNCTION public.reserve_coupon(p_booking uuid, p_cents integer) RETURNS text
         LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
         AS $f$ BEGIN RETURN 'changed'; END $f$`,
      `CREATE OR REPLACE FUNCTION public.reserve_coupon(p_booking uuid, p_cents integer) RETURNS text
         LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
         AS $f$
BEGIN
  -- a semicolon; and a role name project_admin inside a body must not matter
  RETURN 'ok;' || p_cents::text;
END
$f$`,
      "functions",
    );
    expect(report.differences[0].key).toBe(
      "reserve_coupon(p_booking uuid, p_cents integer)",
    );
  });

  test("a changed constraint is reported", async () => {
    await inject(
      `ALTER TABLE public.promo_windows DROP CONSTRAINT promo_windows_no_overlap`,
      `ALTER TABLE ONLY public.promo_windows ADD CONSTRAINT promo_windows_no_overlap EXCLUDE USING gist (tstzrange(COALESCE(starts_at, '-infinity'::timestamp with time zone), COALESCE(ends_at, 'infinity'::timestamp with time zone), '[]'::text) WITH &&) WHERE (enabled)`,
      "constraints",
    );
  });

  test("a missing index and a missing trigger are reported", async () => {
    await inject(
      "DROP INDEX public.bookings_status_idx",
      "CREATE INDEX bookings_status_idx ON public.bookings USING btree (status)",
      "indexes",
    );
    await inject(
      "DROP TRIGGER bookings_touch ON public.bookings",
      "CREATE TRIGGER bookings_touch BEFORE UPDATE ON public.bookings FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at()",
      "triggers",
    );
  });

  test("a row count and a row's content are reported", async () => {
    await target.exec("DELETE FROM public.newsletter_open");
    try {
      const report = diffCatalogs(
        await catalogOf(source, true),
        await catalogOf(target, true),
      );
      const cats = report.differences.map((d) => d.category);
      expect(cats).toContain("row counts");
      expect(cats).toContain("row content");
    } finally {
      await target.exec(
        "INSERT INTO public.newsletter_open (id, email) VALUES (1, 'open@example.test')",
      );
    }
    await target.exec(
      "UPDATE public.coupons SET name = 'changed' WHERE code = 'NEWSLETTER10'",
    );
    try {
      const report = diffCatalogs(
        await catalogOf(source, true),
        await catalogOf(target, true),
      );
      expect(report.differences.map((d) => d.category)).toEqual([
        "row content",
      ]);
    } finally {
      await target.exec(
        "UPDATE public.coupons SET name = E'News\\\\letter' WHERE code = 'NEWSLETTER10'",
      );
    }
  });

  test("an admin function that comes back on the target is a critical failure, never allowed", async () => {
    await inject(
      `CREATE FUNCTION public.admin_verify_email(p_email text) RETURNS void LANGUAGE sql AS $f$ SELECT 1 $f$`,
      "DROP FUNCTION public.admin_verify_email(text)",
      "functions",
      "critical",
    );
  });

  test("CREATE on schema public for anon is critical, a lost USAGE is reported, the source's schema ACL is not compared", async () => {
    await inject(
      "GRANT CREATE ON SCHEMA public TO anon",
      "REVOKE CREATE ON SCHEMA public FROM anon",
      "schema privileges",
      "critical",
    );
    await inject(
      "REVOKE USAGE ON SCHEMA public FROM authenticated",
      "GRANT USAGE ON SCHEMA public TO authenticated",
      "schema privileges",
      "error",
    );
    // PUBLIC and pg_database_owner on the source or the target's own owner roles are not a difference
    await source.exec("GRANT USAGE ON SCHEMA public TO PUBLIC");
    try {
      const report = diffCatalogs(
        await catalogOf(source),
        await catalogOf(target),
      );
      expect(report.differences, formatReport(report)).toEqual([]);
    } finally {
      await source.exec("REVOKE USAGE ON SCHEMA public FROM PUBLIC");
    }
  });

  test("a default privilege reopened on the target is critical", async () => {
    await inject(
      "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT ON TABLES TO authenticated",
      "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated",
      "target default privileges",
      "critical",
    );
  });

  test("an extra table on the target and a source-only extension are told apart", async () => {
    const report = await inject(
      "CREATE TABLE public.extra_t (id int)",
      "DROP TABLE public.extra_t",
      "tables",
    );
    expect(report.differences.some((d) => d.key === "extra_t")).toBe(true);
    // pg_cron on the source only is allowed; the same extension name on the target only is also listed apart
    const cat = await catalogOf(source);
    const tcat = await catalogOf(target);
    cat.extensions.push({ name: "vector", version: "0.8", schema: "public" });
    expect(diffCatalogs(cat, tcat).ok).toBe(true);
    tcat.extensions.push({ name: "vector", version: "0.8", schema: "public" });
    cat.extensions = cat.extensions.filter((e) => e.name !== "vector");
    expect(diffCatalogs(cat, tcat).ok).toBe(false);
  });
});

describe("what the restore says about the target, and when it stops", () => {
  test("the identity is the server's own answer, with the row counts of bookings and contacts", async () => {
    const id = await readIdentity(tgt());
    expect(id.database).toBe("postgres");
    expect(id.serverVersion).toMatch(/^\d+/);
    expect(id.bookings).toBe(2);
    expect(id.contacts).toBeNull(); // the synthetic schema has no contacts table
    expect(id.looksLikeInsforge).toBe(false);
    const pre = await preflight(tgt(), []);
    // a live-looking target is not wiped on the word alone
    const stop = blockers(pre, {
      wipe: true,
      confirm: "postgres",
      allowEmptyUsers: false,
      allowDataLoss: false,
    });
    expect(stop.join(" ")).toContain("--allow-data-loss");
    expect(
      blockers(pre, {
        wipe: true,
        confirm: "postgres",
        allowEmptyUsers: false,
        allowDataLoss: true,
      }),
    ).toEqual([]);
  });

  test("a source-like connection is refused by runRestore before it wipes or writes anything", async () => {
    const insforgeLike = newPglite();
    await insforgeLike.exec(SOURCE_BASE_SQL);
    await insforgeLike.exec("CREATE TABLE public.bookings (id int)");
    await insforgeLike.exec("INSERT INTO public.bookings VALUES (1)");
    expect((await readIdentity(pgliteDb(insforgeLike))).looksLikeInsforge).toBe(
      true,
    );
    await expect(
      runRestore(
        pgliteDb(insforgeLike),
        ["CREATE TABLE public.nope (id int);"],
        { wipe: true },
      ),
    ).rejects.toThrow(/does not look like the Supabase target/);
    expect(
      (
        await insforgeLike.query(
          "SELECT count(*)::int AS n FROM public.bookings",
        )
      ).rows,
    ).toEqual([{ n: 1 }]);
    await insforgeLike.close();
  });

  test("a failed INSERT is reported without its values, through the real restore", async () => {
    const t = newPglite();
    await t.exec(SUPABASE_FRESH_SQL);
    await t.exec(PREPARE);
    await t.exec(userSeedSql);
    const secret = "ya29.A0-SECRET-TOKEN";
    let message = "";
    try {
      await runRestore(
        pgliteDb(t),
        [
          "CREATE TABLE public.service_configs (id uuid PRIMARY KEY, google_access_token text NOT NULL);",
          `INSERT INTO public.service_configs VALUES ('${USER_A}', '${secret}');`,
          `INSERT INTO public.service_configs VALUES ('${USER_A}', '${secret}');`,
        ],
        { wipe: false },
      );
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toBe(
      'statement 3 of 3 failed (INSERT public.service_configs; SQLSTATE 23505): duplicate key value violates unique constraint "service_configs_pkey"',
    );
    expect(message).not.toContain(secret);
    expect(message).not.toContain(USER_A);
    await t.close();
  });
});

describe("PostgREST is told to reload, at commit and only then", () => {
  test("NOTIFY pgrst arrives after a successful restore and never after a failed one", async () => {
    const t = newPglite();
    await t.exec(SUPABASE_FRESH_SQL);
    await t.exec(userSeedSql);
    const heard: string[] = [];
    await t.listen("pgrst", (payload) => heard.push(payload));
    await t.exec(PREPARE);
    // prepare-target.sql ends with the two notifications
    expect(heard).toEqual(["reload schema", "reload config"]);
    heard.length = 0;
    await expect(
      runRestore(
        pgliteDb(t),
        ["CREATE TABLE public.a (id int);", "CREATE TABLE public.a (id int);"],
        { wipe: false },
      ),
    ).rejects.toThrow(/statement 2 of 2 failed/);
    expect(heard).toEqual([]);
    await runRestore(
      pgliteDb(t),
      [
        "CREATE TABLE public.coupons (id int);",
        "CREATE FUNCTION public.reserve_coupon(a int) RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;",
        "CREATE FUNCTION public.release_coupon_use(a int) RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;",
      ],
      { wipe: false },
    );
    expect(heard).toEqual(["reload schema", "reload config"]);
    await t.close();
  });
});

describe("wipe, then restore again from scratch", () => {
  test("the wipe empties public but keeps the schema, its default privileges and the extensions", async () => {
    await target.exec(WIPE_PUBLIC_SQL);
    const pre = await preflight(tgt(), []);
    expect(pre.nonEmpty).toEqual([]);
    expect(pre.openDefaults).toEqual([]);
    expect(pre.hasBtreeGist).toBe(true);
    expect(pre.authUsers).toBe(2);
  });

  /**
   * The wipe drops public.get_user_role with CASCADE, and the three WRITE policies of
   * storage.objects call it, so they go with it (writes fail closed; the public read
   * does not depend on it and stays). Parity names them, and storage-policies.sql, which
   * the runbook runs after the restore anyway, puts them back.
   */
  const WRITES_LOST_WITH_THE_WIPE = [
    "policy admin_staff_delete_events",
    "policy admin_staff_update_events",
    "policy admin_staff_upload_events",
  ];
  const storageDifferences = async () =>
    diffCatalogs(await catalogOf(source, true), await catalogOf(target, true));

  test("the second restore is green again, with the same row content, once storage-policies.sql has put back the three writes the wipe dropped with get_user_role", async () => {
    await runRestore(tgt(), filterDump(FAKE_DUMP).kept, { wipe: false });
    const before = await storageDifferences();
    expect(
      before.differences.map((d) => d.key).sort(),
      formatReport(before),
    ).toEqual(WRITES_LOST_WITH_THE_WIPE);
    expect(
      (await catalogOf(target)).storageObjects?.policies.map((p) => p.name),
    ).toEqual(["public_read_events"]);
    await target.exec(STORAGE_POLICIES);
    const report = await storageDifferences();
    expect(report.differences, formatReport(report)).toEqual([]);
  });

  test("restoring over a non-empty target with the wipe flag drops and reloads in one transaction", async () => {
    const result = await runRestore(tgt(), filterDump(FAKE_DUMP).kept, {
      wipe: true,
    });
    expect(result.wiped).toBe(true);
    const before = await storageDifferences();
    expect(
      before.differences.map((d) => d.key).sort(),
      formatReport(before),
    ).toEqual(WRITES_LOST_WITH_THE_WIPE);
    await target.exec(STORAGE_POLICIES);
    const report = await storageDifferences();
    expect(report.ok, formatReport(report)).toBe(true);
  });
});

describe("the old host scan", () => {
  const HOST = "abc123.eu-central.insforge.app";

  test("finds the old host in text, varchar and jsonb columns of any table, and reports a clean target", async () => {
    const t = newPglite();
    await t.exec(`
      CREATE TABLE public.blog_posts (id int, cover_image_url text, other varchar(200), n int);
      CREATE TABLE public.races (id int, image_url text, meta jsonb, tags text[]);
      INSERT INTO public.blog_posts VALUES
        (1, 'https://${HOST}/api/storage/buckets/blog/objects/a.webp', 'fine', 1),
        (2, 'https://elsewhere.test/x.png', 'see https://${HOST}/y', 2);
      INSERT INTO public.races VALUES
        (1, 'https://supabase.test/x.webp', '{"gallery":["https://${HOST}/z.webp"]}', '{"a"}'),
        (2, NULL, NULL, ARRAY['https://${HOST}/q']);
    `);
    const hits = await pgliteDb(t).readOnly((tx) =>
      scanHost(readOnlyGuard(tx), HOST),
    );
    expect(hits).toEqual([
      { table: "blog_posts", column: "cover_image_url", rows: 1 },
      { table: "blog_posts", column: "other", rows: 1 },
      { table: "races", column: "meta", rows: 1 },
      { table: "races", column: "tags", rows: 1 },
    ]);
    const verdict = hostScanDifferences(hits, hits);
    expect(verdict.differences.length).toBe(4);
    expect(verdict.differences[0].category).toBe("old host left on the target");
    expect(verdict.info[0]).toContain("blog_posts.cover_image_url");
    expect(hostScanDifferences(hits, []).differences).toEqual([]);
    await t.close();
  });

  test("the scan is read only and refuses a host that is not a host", async () => {
    await expect(
      pgliteDb(target).readOnly((tx) =>
        scanHost(readOnlyGuard(tx), "x'; DROP TABLE a;--"),
      ),
    ).rejects.toThrow(/--old-host/);
    const cat = await catalogOf(target, true);
    expect(cat.rowCounts.coupons).toBe("2");
  });
});

describe("the read-only guarantee", () => {
  test("a write inside the read-only transaction is refused by Postgres itself", async () => {
    await expect(
      tgt().readOnly((tx) =>
        tx.query("INSERT INTO public.newsletter_open (email) VALUES ('w')"),
      ),
    ).rejects.toThrow(/read-only/i);
  });

  test("the guard refuses a write before it is even sent", async () => {
    await expect(
      tgt().readOnly((tx) =>
        readOnlyGuard(tx).query("DELETE FROM public.coupons"),
      ),
    ).rejects.toThrow(/read-only session: refusing/);
  });

  test("collectCatalog refuses to run outside a read-only transaction", async () => {
    await expect(collectCatalog(tgt())).rejects.toThrow(
      /READ ONLY transaction/,
    );
  });

  test("after all of it the source was never written to", async () => {
    const a = await catalogOf(source, true);
    const b = await catalogOf(source, true);
    expect(a).toEqual(b);
    expect(a.rowCounts.coupons).toBe("2");
    expect(USER_B).toBeTruthy();
  });
});
