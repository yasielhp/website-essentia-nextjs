import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readOnlyGuard } from "./db";
import {
  OPEN_DEFAULT_ACL_SQL,
  OPEN_SCHEMA_CREATE_SQL,
  describeOpenDefault,
} from "./default-acl";
import { collectCatalog, diffCatalogs } from "./parity-lib";
import { blockers, preflight } from "./restore-lib";
import { SUPABASE_FRESH_SQL, newPglite, pgliteDb } from "./test-helpers";

/**
 * The three places that decide "a default privilege is still open" must agree:
 * prepare-target.sql's own assertion (a standalone psql file with its own copy of
 * the query), the restore's preflight (OPEN_DEFAULT_ACL_SQL) and parity's rule on
 * the target. The same hostile states go through all of them. PUBLIC is grantee 0
 * and, for functions, is also the built-in default when no entry exists: the old
 * check (grantee anon or authenticated, rows of pg_default_acl only) saw neither.
 */
const PREPARE = readFileSync(
  join(import.meta.dir, "prepare-target.sql"),
  "utf8",
);
const ASSERT_BLOCK = (() => {
  const m = /DO \$assert\$[\s\S]*?\$assert\$;/.exec(PREPARE);
  if (!m)
    throw new Error("the assert block of prepare-target.sql was not found");
  return m[0];
})();
const ASSERT_SCHEMA_BLOCK = (() => {
  const m = /DO \$assert_schema\$[\s\S]*?\$assert_schema\$;/.exec(PREPARE);
  if (!m) throw new Error("the schema assert block was not found");
  return m[0];
})();

async function verdicts(pg: PGlite) {
  const sqlRows = (
    await pg.query<Record<string, unknown>>(OPEN_DEFAULT_ACL_SQL)
  ).rows;
  let prepareRaised: string | null = null;
  try {
    await pg.exec(ASSERT_BLOCK);
  } catch (error) {
    prepareRaised = (error as Error).message;
  }
  const pre = await preflight(pgliteDb(pg), []);
  const cat = await pgliteDb(pg).readOnly((tx) =>
    collectCatalog(readOnlyGuard(tx)),
  );
  const report = diffCatalogs(cat, cat);
  return {
    sql: sqlRows.map(describeOpenDefault),
    prepareRaised,
    preflight: pre.openDefaults,
    blocked: blockers(pre, {
      wipe: false,
      confirm: null,
      allowEmptyUsers: true,
      allowDataLoss: false,
    }).some((b) => b.includes("default privileges still open")),
    parity: report.differences.filter(
      (d) => d.category === "target default privileges",
    ),
  };
}

describe("one definition of an open default privilege", () => {
  let pg: PGlite;
  beforeAll(async () => {
    pg = newPglite();
    await pg.exec(SUPABASE_FRESH_SQL);
  }, 60_000);
  afterAll(async () => {
    await pg.close();
  });

  test("a fresh Supabase is open for all of them, PUBLIC's built-in EXECUTE on functions included", async () => {
    const v = await verdicts(pg);
    expect(v.sql.length).toBeGreaterThan(0);
    expect(v.prepareRaised).toContain("still open");
    expect(v.blocked).toBe(true);
    expect(v.parity.length).toBeGreaterThan(0);
    // postgres has no global entry for functions: only the built-in default says PUBLIC
    expect(v.sql.join("\n")).toContain(
      "postgres (global (built-in default, no entry), objtype f) gives PUBLIC EXECUTE",
    );
    expect(v.parity.map((d) => d.key).join("\n")).toContain("-> PUBLIC");
    // and the three lists name the same entries
    expect(v.preflight).toEqual(v.sql);
    expect(v.prepareRaised).toContain("gives PUBLIC EXECUTE");
  });

  test("after prepare-target.sql every one of them is clean, and a second run changes nothing", async () => {
    await pg.exec(PREPARE);
    await pg.exec(PREPARE);
    const v = await verdicts(pg);
    expect(v.sql).toEqual([]);
    expect(v.prepareRaised).toBeNull();
    expect(v.preflight).toEqual([]);
    expect(v.blocked).toBe(false);
    expect(v.parity).toEqual([]);
  });

  const HOSTILE: { name: string; open: string; close: string; says: string }[] =
    [
      {
        name: "tables, schema-wide, to anon",
        open: "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT ON TABLES TO anon",
        close:
          "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon",
        says: "gives anon SELECT",
      },
      {
        name: "tables, schema-wide, to authenticated",
        open: "ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT INSERT ON TABLES TO authenticated",
        close:
          "ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated",
        says: "gives authenticated INSERT",
      },
      {
        name: "tables, schema-wide, to PUBLIC",
        open: "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT ON TABLES TO PUBLIC",
        close:
          "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC",
        says: "gives PUBLIC SELECT",
      },
      {
        name: "tables, global, to PUBLIC",
        open: "ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin GRANT SELECT ON TABLES TO PUBLIC",
        close:
          "ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin REVOKE ALL ON TABLES FROM PUBLIC",
        says: "gives PUBLIC SELECT",
      },
      {
        name: "sequences, global, to authenticated",
        open: "ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin GRANT USAGE ON SEQUENCES TO authenticated",
        close:
          "ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin REVOKE ALL ON SEQUENCES FROM authenticated",
        says: "gives authenticated USAGE",
      },
      {
        name: "sequences, schema-wide, to PUBLIC",
        open: "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT USAGE ON SEQUENCES TO PUBLIC",
        close:
          "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC",
        says: "gives PUBLIC USAGE",
      },
      {
        name: "functions, schema-wide, to anon",
        open: "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon",
        close:
          "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon",
        says: "gives anon EXECUTE",
      },
      {
        name: "functions, global, to PUBLIC (the built-in default put back)",
        open: "ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC",
        close:
          "ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC",
        says: "gives PUBLIC EXECUTE",
      },
    ];

  for (const h of HOSTILE) {
    test(`${h.name}: all of them see it, and closing it clears all of them`, async () => {
      await pg.exec(h.open);
      try {
        const v = await verdicts(pg);
        expect(v.sql.join("\n"), "OPEN_DEFAULT_ACL_SQL").toContain(h.says);
        expect(v.prepareRaised, "prepare-target.sql assertion").toContain(
          h.says,
        );
        expect(v.preflight.join("\n"), "preflight").toContain(h.says);
        expect(v.blocked, "restore blockers").toBe(true);
        expect(v.parity.length, "parity").toBeGreaterThan(0);
      } finally {
        await pg.exec(h.close);
      }
      const v = await verdicts(pg);
      expect(v.sql).toEqual([]);
      expect(v.prepareRaised).toBeNull();
      expect(v.parity).toEqual([]);
    });
  }

  test("CREATE on schema public for PUBLIC or anon is seen by the preflight, the assertion and parity, and prepare revokes it", async () => {
    for (const grantee of ["PUBLIC", "anon", "authenticated"]) {
      await pg.exec(`GRANT CREATE ON SCHEMA public TO ${grantee}`);
      const found = (
        await pg.query<{ grantee: string }>(OPEN_SCHEMA_CREATE_SQL)
      ).rows;
      expect(found.map((r) => r.grantee)).toEqual([grantee]);
      expect((await preflight(pgliteDb(pg), [])).openSchemaCreate).toEqual([
        grantee,
      ]);
      await expect(pg.exec(ASSERT_SCHEMA_BLOCK)).rejects.toThrow(
        new RegExp(`still lets ${grantee} create`),
      );
      const cat = await pgliteDb(pg).readOnly((tx) =>
        collectCatalog(readOnlyGuard(tx)),
      );
      expect(diffCatalogs(cat, cat).differences.map((d) => d.key)).toContain(
        `schema public | ${grantee} | CREATE`,
      );
      await pg.exec(PREPARE); // REVOKE CREATE ON SCHEMA public FROM PUBLIC, anon, authenticated
      expect((await pg.query(OPEN_SCHEMA_CREATE_SQL)).rows).toEqual([]);
    }
  });
});
