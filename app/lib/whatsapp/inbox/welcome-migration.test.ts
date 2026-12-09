import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

/**
 * `insforge/migrations/20261207_whatsapp_welcome.sql`, applied on top of the
 * inbox's own migration, twice, on a Postgres in memory (PGlite) with the
 * roles of Supabase. What it pins: one nullable column and nothing else; rows
 * that were already there keep NULL; the privileges of the table are as the
 * inbox's migration left them (nothing for the browser's roles, the service
 * key can write the new column); and the file says on its first line when it was applied.
 */

const DIR = join(
  import.meta.dir,
  "..",
  "..",
  "..",
  "..",
  "insforge",
  "migrations",
);
const INBOX = readFileSync(join(DIR, "20261207_whatsapp_inbox.sql"), "utf8");
const source = readFileSync(join(DIR, "20261207_whatsapp_welcome.sql"), "utf8");

let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (id uuid PRIMARY KEY);
    CREATE TABLE contacts (id uuid PRIMARY KEY, name text);
  `);
  await db.exec(INBOX);
  // A conversation that exists BEFORE the migration: it must come out with NULL.
  await db.exec(
    `INSERT INTO whatsapp_conversations (phone) VALUES ('+34600112233')`,
  );
  await db.exec(source);
  // Applied again: the column is added only if missing.
  await db.exec(source);
}, 60_000);

afterAll(async () => {
  await db.close();
});

describe("the file", () => {
  test("says on its first line that it is applied", () => {
    expect(source.split("\n")[0]).toMatch(
      /^-- APPLIED to the live database on 2026-12-09 /,
    );
  });

  test("runs in one transaction and has a rollback block", () => {
    expect(source).toMatch(/^BEGIN;$/m);
    expect(source).toMatch(/^COMMIT;$/m);
    expect(source).toContain(
      "ALTER TABLE public.whatsapp_conversations DROP COLUMN IF EXISTS welcomed_at;",
    );
  });

  test("creates no function, table, policy or grant", () => {
    const code = source
      .split("\n")
      .filter((line) => !line.startsWith("--"))
      .join("\n");
    expect(code).not.toMatch(
      /CREATE\s+(OR\s+REPLACE\s+)?(FUNCTION|TABLE|POLICY)/i,
    );
    expect(code).not.toMatch(/\b(GRANT|REVOKE)\b/i);
    expect(code.match(/ALTER TABLE/g)).toHaveLength(1);
  });
});

describe("the column", () => {
  test("is a nullable timestamptz with no default, and the only one added", async () => {
    const { rows } = await db.query<{
      column_name: string;
      data_type: string;
      is_nullable: string;
      column_default: string | null;
    }>(
      `SELECT column_name, data_type, is_nullable, column_default
         FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'whatsapp_conversations'
          AND column_name = 'welcomed_at'`,
    );
    expect(rows).toEqual([
      {
        column_name: "welcomed_at",
        data_type: "timestamp with time zone",
        is_nullable: "YES",
        column_default: null,
      },
    ]);
  });

  test("leaves the conversations that were already there with none", async () => {
    const { rows } = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM whatsapp_conversations WHERE welcomed_at IS NOT NULL`,
    );
    expect(rows[0]!.n).toBe(0);
  });

  test("the table's privileges are as the inbox's migration left them", async () => {
    const { rows } = await db.query<{
      rolname: string;
      sel: boolean;
      upd: boolean;
    }>(
      `SELECT r.rolname,
              has_column_privilege(r.rolname, 'public.whatsapp_conversations', 'welcomed_at', 'SELECT') AS sel,
              has_column_privilege(r.rolname, 'public.whatsapp_conversations', 'welcomed_at', 'UPDATE') AS upd
         FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(rolname)
        ORDER BY 1`,
    );
    expect(rows).toEqual([
      { rolname: "anon", sel: false, upd: false },
      { rolname: "authenticated", sel: false, upd: false },
      { rolname: "service_role", sel: true, upd: true },
    ]);
  });

  test("row level security is still on, with no policy", async () => {
    const { rows } = await db.query<{ relrowsecurity: boolean }>(
      `SELECT relrowsecurity FROM pg_class WHERE oid = 'public.whatsapp_conversations'::regclass`,
    );
    expect(rows[0]!.relrowsecurity).toBe(true);
    const policies = await db.query(
      `SELECT 1 FROM pg_policies WHERE tablename = 'whatsapp_conversations'`,
    );
    expect(policies.rows).toHaveLength(0);
  });

  test("the claim is a compare and set: only one of two racing updates lands", async () => {
    const claim = (stamp: string) =>
      db.query(
        `UPDATE whatsapp_conversations SET welcomed_at = $1
          WHERE phone = '+34600112233' AND welcomed_at IS NULL RETURNING id`,
        [stamp],
      );
    const first = await claim("2026-12-07T10:00:00Z");
    const second = await claim("2026-12-07T10:00:01Z");
    expect(first.rows).toHaveLength(1);
    expect(second.rows).toHaveLength(0);
  });
});
