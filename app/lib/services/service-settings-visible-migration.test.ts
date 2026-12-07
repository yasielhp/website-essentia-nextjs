import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

/**
 * `insforge/migrations/20261207_service_settings_visible.sql`, applied as it is
 * (twice: it can be run again) to a Postgres in memory that holds the table as
 * the live database does: row level security on, the two read policies of
 * `20261124_service_tiers_and_settings_rls`, the browser's writes revoked.
 * Then the column is what the code expects, and nothing of the table's
 * protection moved.
 *
 * `auth.uid()` and `get_user_role()` are stand-ins that read a setting: what is
 * under test is that the migration leaves the policies alone, not Supabase's
 * functions.
 */
const source = readFileSync(
  join(
    import.meta.dir,
    "../../../insforge/migrations/20261207_service_settings_visible.sql",
  ),
  "utf8",
);

let db: PGlite;

const ADMIN = "00000000-0000-0000-0000-00000000000a";

/** The SQLSTATE a statement fails with, "none" if it does not. */
async function sqlstate(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return "none";
  } catch (error) {
    return (error as { code?: string }).code ?? "no code";
  }
}

/** Runs as a browser role (signed in as an administrator, or anonymous), and always comes back. */
async function as<T>(who: "anon" | "admin", run: () => Promise<T>): Promise<T> {
  const role = who === "anon" ? "anon" : "authenticated";
  await db.exec(
    `RESET ROLE; SELECT set_config('test.uid', '${who === "anon" ? "" : ADMIN}', false), set_config('test.role', '${who === "anon" ? "" : "admin"}', false); SET ROLE ${role}`,
  );
  try {
    return await run();
  } finally {
    await db.exec("RESET ROLE; SET ROLE app_owner");
  }
}

const rows = async (sql: string) => (await db.query(sql)).rows;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE app_owner NOLOGIN;
    GRANT ALL ON SCHEMA public TO app_owner;
    GRANT USAGE ON SCHEMA public TO anon, authenticated;
    CREATE SCHEMA auth;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated, app_owner;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
    CREATE FUNCTION public.get_user_role(uuid) RETURNS text LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('test.role', true), '') $$;
    GRANT EXECUTE ON FUNCTION auth.uid(), public.get_user_role(uuid) TO anon, authenticated;
    SET ROLE app_owner;
    CREATE TABLE service_settings (
      id text PRIMARY KEY,
      title text NOT NULL,
      active boolean NOT NULL DEFAULT true,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    GRANT SELECT ON service_settings TO anon, authenticated;
    ALTER TABLE service_settings ENABLE ROW LEVEL SECURITY;
    CREATE POLICY "anyone_read_active_service_settings" ON service_settings
      FOR SELECT TO anon, authenticated USING (active);
    CREATE POLICY "team_read_all_service_settings" ON service_settings
      FOR SELECT TO authenticated
      USING (get_user_role(auth.uid()) = ANY (ARRAY['admin', 'staff', 'partner']));
    INSERT INTO service_settings (id, title, active) VALUES
      ('manual-therapies', 'Manual Therapies', true),
      ('facial-therapies', 'Therapeutic Facials', false),
      ('intravenous-therapy', 'Intravenous Therapy', true),
      ('red-light-therapy', 'Red Light Therapy', true);
  `);
  await db.exec(source);
}, 60_000);

afterAll(async () => {
  await db.close();
});

describe("the file", () => {
  test("says on its first line whether it was applied", () => {
    expect(source.split("\n")[0]).toMatch(
      /^-- (NOT APPLIED YET|APPLIED to the live database on 2026-\d\d-\d\d)/,
    );
  });

  test("is one statement: the column, and no policy, grant or revoke", () => {
    const sql = source
      .split("\n")
      .filter(
        (line) => !line.startsWith("--") && !/^(BEGIN|COMMIT);$/.test(line),
      )
      .join("\n")
      .trim();
    expect(sql).toBe(
      "ALTER TABLE public.service_settings ADD COLUMN IF NOT EXISTS visible boolean NOT NULL DEFAULT true;",
    );
  });
});

describe("service_settings.visible", () => {
  test("is a boolean that cannot be empty and is true unless said otherwise", async () => {
    expect(
      await rows(
        `SELECT data_type, is_nullable, column_default
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'service_settings'
           AND column_name = 'visible'`,
      ),
    ).toEqual([
      { data_type: "boolean", is_nullable: "NO", column_default: "true" },
    ]);
    expect(
      await sqlstate(() =>
        db.query(
          "UPDATE service_settings SET visible = NULL WHERE id = 'manual-therapies'",
        ),
      ),
    ).toBe("23502");
  });

  test("every row that existed is visible, the ones not bookable and the 'coming soon' ones too", async () => {
    expect(
      await rows(
        "SELECT id, active, visible FROM service_settings ORDER BY id",
      ),
    ).toEqual([
      { id: "facial-therapies", active: false, visible: true },
      { id: "intravenous-therapy", active: true, visible: true },
      { id: "manual-therapies", active: true, visible: true },
      { id: "red-light-therapy", active: true, visible: true },
    ]);
  });

  test("a row made afterwards without saying is visible", async () => {
    await db.query(
      "INSERT INTO service_settings (id, title) VALUES ('new-one', 'New')",
    );
    expect(
      await rows("SELECT visible FROM service_settings WHERE id = 'new-one'"),
    ).toEqual([{ visible: true }]);
    await db.query("DELETE FROM service_settings WHERE id = 'new-one'");
  });

  test("running the file again is fine, and keeps a switch that was already pressed", async () => {
    await db.query(
      "UPDATE service_settings SET visible = false WHERE id = 'intravenous-therapy'",
    );
    await db.exec(source);
    expect(
      await rows(
        "SELECT visible FROM service_settings WHERE id = 'intravenous-therapy'",
      ),
    ).toEqual([{ visible: false }]);
    await db.query(
      "UPDATE service_settings SET visible = true WHERE id = 'intravenous-therapy'",
    );
  });
});

describe("what it leaves alone", () => {
  test("row level security is still on, with the same two read policies", async () => {
    expect(
      await rows(
        "SELECT relrowsecurity FROM pg_class WHERE oid = 'public.service_settings'::regclass",
      ),
    ).toEqual([{ relrowsecurity: true }]);
    expect(
      await rows(
        `SELECT policyname, cmd FROM pg_policies
         WHERE schemaname = 'public' AND tablename = 'service_settings'
         ORDER BY policyname`,
      ),
    ).toEqual([
      { policyname: "anyone_read_active_service_settings", cmd: "SELECT" },
      { policyname: "team_read_all_service_settings", cmd: "SELECT" },
    ]);
  });

  test("the public key still reads only the bookable rows, so it cannot tell 'not bookable' from 'no row'", async () => {
    expect(
      await as("anon", () =>
        rows("SELECT id, visible FROM service_settings ORDER BY id"),
      ),
    ).toEqual([
      { id: "intravenous-therapy", visible: true },
      { id: "manual-therapies", visible: true },
      { id: "red-light-therapy", visible: true },
    ]);
  });

  test("the team reads every row with both switches (the card in Settings)", async () => {
    expect(
      await as("admin", () =>
        rows(
          "SELECT id, active, visible FROM service_settings WHERE id = 'facial-therapies'",
        ),
      ),
    ).toEqual([{ id: "facial-therapies", active: false, visible: true }]);
  });

  test("no browser role writes the new column, an administrator's session included", async () => {
    for (const who of ["anon", "admin"] as const) {
      expect(
        await as(who, () =>
          sqlstate(() =>
            db.query(
              "UPDATE service_settings SET visible = false WHERE id = 'manual-therapies'",
            ),
          ),
        ),
      ).toBe("42501");
    }
    expect(
      await rows(
        "SELECT visible FROM service_settings WHERE id = 'manual-therapies'",
      ),
    ).toEqual([{ visible: true }]);
  });
});
