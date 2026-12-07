import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

/**
 * `insforge/migrations/20261207_whatsapp_agent_api_key.sql`, applied as it is
 * (twice: it can be run again) to a Postgres in memory. The roles are the live
 * ones' stand-ins, with the WORST default privileges either database has had:
 * `anon`, `authenticated` AND `service_role` (BYPASSRLS) are handed SELECT,
 * INSERT, UPDATE and DELETE on every new table. That is what the live database
 * does for the service key (seen 2026-12-07: the first apply left it with
 * DELETE), so what each role ends with is only what the file leaves it.
 *
 * The table holds a secret (sealed), so it is closed harder than the others:
 * the browser's roles cannot even SELECT it, RLS or not.
 */
const source = readFileSync(
  join(
    import.meta.dir,
    "../../../../insforge/migrations/20261207_whatsapp_agent_api_key.sql",
  ),
  "utf8",
);

const TABLE = "whatsapp_agent_api_keys";
let db: PGlite;

async function q<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows;
}

/** The SQLSTATE a statement fails with, "none" if it does not. */
async function sqlstate(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return "none";
  } catch (error) {
    return (error as { code?: string }).code ?? "no code";
  }
}

/** Runs as one of the roles, and always comes back to the owner. */
async function as<T>(
  role: "anon" | "authenticated" | "service_role",
  run: () => Promise<T>,
): Promise<T> {
  await db.exec(`RESET ROLE; SET ROLE ${role}`);
  try {
    return await run();
  } finally {
    await db.exec("RESET ROLE; SET ROLE app_owner");
  }
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE ROLE app_owner NOLOGIN;
    GRANT ALL ON SCHEMA public TO app_owner;
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA public
      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO anon, authenticated, service_role;
    SET ROLE app_owner;
  `);
  await db.exec(source);
  await db.exec(source);
}, 60_000);

afterAll(async () => {
  await db.close();
});

describe("the file", () => {
  test("says on its first line whether it was applied", () => {
    expect(source.split("\n")[0]).toMatch(
      /^-- APPLIED to the live database on 2026-12-07 /,
    );
  });

  test("creates this one table and no function", () => {
    expect(
      [...source.matchAll(/CREATE TABLE IF NOT EXISTS public\.(\w+)/g)].map(
        (m) => m[1],
      ),
    ).toEqual([TABLE]);
    expect(/CREATE (OR REPLACE )?FUNCTION/i.test(source)).toBe(false);
  });
});

describe("who may touch the sealed key", () => {
  test("row level security is on and there is no policy", async () => {
    expect(
      await q(
        `SELECT relrowsecurity FROM pg_class WHERE oid = 'public.${TABLE}'::regclass`,
      ),
    ).toEqual([{ relrowsecurity: true }]);
    expect(
      await q(`SELECT policyname FROM pg_policies WHERE tablename = $1`, [
        TABLE,
      ]),
    ).toEqual([]);
  });

  test("the browser's roles hold NO privilege at all, SELECT included; the service key reads and writes, and does not delete", async () => {
    const rows = await q<{ rolname: string; privs: string }>(
      `SELECT r.rolname,
              concat_ws(',',
                CASE WHEN has_table_privilege(r.rolname, 'public.${TABLE}', 'SELECT') THEN 'select' END,
                CASE WHEN has_table_privilege(r.rolname, 'public.${TABLE}', 'INSERT') THEN 'insert' END,
                CASE WHEN has_table_privilege(r.rolname, 'public.${TABLE}', 'UPDATE') THEN 'update' END,
                CASE WHEN has_table_privilege(r.rolname, 'public.${TABLE}', 'DELETE') THEN 'delete' END
              ) AS privs
       FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(rolname)
       ORDER BY 1`,
    );
    expect(rows).toEqual([
      { rolname: "anon", privs: "" },
      { rolname: "authenticated", privs: "" },
      { rolname: "service_role", privs: "select,insert,update" },
    ]);
  });

  test("with the public key: every statement is refused outright (42501), a read too", async () => {
    await as("service_role", () =>
      db.query(
        `INSERT INTO ${TABLE} (provider, ciphertext, hint) VALUES ('anthropic', 'v1.a.b.c', '1234')
         ON CONFLICT (provider) DO UPDATE SET ciphertext = EXCLUDED.ciphertext`,
      ),
    );
    for (const role of ["anon", "authenticated"] as const) {
      for (const sql of [
        `SELECT * FROM ${TABLE}`,
        `INSERT INTO ${TABLE} (provider, ciphertext, hint) VALUES ('anthropic', 'x', '0000')`,
        `UPDATE ${TABLE} SET ciphertext = 'stolen'`,
        `DELETE FROM ${TABLE}`,
      ]) {
        expect({
          role,
          sql,
          state: await as(role, () => sqlstate(() => db.query(sql))),
        }).toEqual({ role, sql, state: "42501" });
      }
    }
  });

  test("the service key saves as the code does (an upsert on the provider) and reads it back; it cannot delete", async () => {
    await as("service_role", () =>
      db.query(
        `INSERT INTO ${TABLE} (provider, ciphertext, hint, updated_by, updated_at)
         VALUES ('anthropic', 'v1.n.t.second', '9876', gen_random_uuid(), now())
         ON CONFLICT (provider) DO UPDATE
           SET ciphertext = EXCLUDED.ciphertext, hint = EXCLUDED.hint,
               updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
      ),
    );
    expect(
      await as("service_role", () =>
        q(`SELECT provider, ciphertext, hint FROM ${TABLE}`),
      ),
    ).toEqual([
      { provider: "anthropic", ciphertext: "v1.n.t.second", hint: "9876" },
    ]);
    expect(
      await as("service_role", () =>
        sqlstate(() => db.query(`DELETE FROM ${TABLE}`)),
      ),
    ).toBe("42501");
  });
});

describe("what a row may hold", () => {
  const insert = (provider: string, ciphertext: string, hint: string) =>
    sqlstate(() =>
      db.query(
        `INSERT INTO ${TABLE} (provider, ciphertext, hint) VALUES ($1, $2, $3)`,
        [provider, ciphertext, hint],
      ),
    );

  test("one row per provider, and only a provider the code knows", async () => {
    expect(await insert("anthropic", "v1.x.y.z", "1234")).toBe("23505");
    expect(await insert("openai", "v1.x.y.z", "1234")).toBe("23514");
  });

  test("a sealed text and a hint are required, and bounded", async () => {
    await db.exec(`DELETE FROM ${TABLE}`);
    expect(await insert("anthropic", "", "1234")).toBe("23514");
    expect(await insert("anthropic", "x".repeat(4001), "1234")).toBe("23514");
    expect(await insert("anthropic", "v1.x.y.z", "")).toBe("23514");
    expect(await insert("anthropic", "v1.x.y.z", "123456789")).toBe("23514");
    expect(await insert("anthropic", "v1.x.y.z", "1234")).toBe("none");
  });
});
