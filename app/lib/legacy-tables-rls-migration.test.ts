import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

/**
 * `insforge/migrations/20261206_legacy_tables_rls.sql`, applied as it is (twice:
 * it can be run again) to a Postgres in memory with the browser's two roles
 * holding every privilege, as the schema's default grants gave them on the
 * live database. Then each role does what the code does, and what it must no
 * longer be able to do.
 *
 * `auth.uid()` and `get_user_role()` are stand-ins that read a setting: the
 * policies' logic is what is under test, not Supabase's functions.
 */
const source = readFileSync(
  join(
    import.meta.dir,
    "../../insforge/migrations/20261206_legacy_tables_rls.sql",
  ),
  "utf8",
);

let db: PGlite;

const ADMIN = "00000000-0000-0000-0000-00000000000a";
const STAFF = "00000000-0000-0000-0000-00000000000b";
const PARTNER = "00000000-0000-0000-0000-00000000000c";
const CLIENT = "00000000-0000-0000-0000-00000000000d";
const ROLE_OF: Record<string, string> = {
  [ADMIN]: "admin",
  [STAFF]: "staff",
  [PARTNER]: "partner",
  [CLIENT]: "client",
};

/** The SQLSTATE a statement fails with, "none" if it does not. */
async function sqlstate(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return "none";
  } catch (error) {
    return (error as { code?: string }).code ?? "no code";
  }
}

/** Runs as a browser role (signed in as `user`, or anonymous), and always comes back. */
async function as<T>(user: string | "anon", run: () => Promise<T>): Promise<T> {
  const role = user === "anon" ? "anon" : "authenticated";
  const uid = user === "anon" ? "" : user;
  await db.exec(
    `RESET ROLE; SELECT set_config('test.uid', '${uid}', false), set_config('test.role', '${ROLE_OF[uid] ?? ""}', false); SET ROLE ${role}`,
  );
  try {
    return await run();
  } finally {
    await db.exec("RESET ROLE; SET ROLE app_owner");
  }
}

const rows = async (sql: string) => (await db.query(sql)).rows;
const affected = async (sql: string) => (await db.query(sql)).affectedRows;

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
    ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA public
      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO anon, authenticated;
    SET ROLE app_owner;
    CREATE TABLE account_locks (id serial PRIMARY KEY, email text);
    CREATE TABLE auth_events (id serial PRIMARY KEY, email text);
    CREATE TABLE booking_calendar_mirrors (id serial PRIMARY KEY, booking_id text);
    CREATE TABLE membership_plans (id text PRIMARY KEY, label text, price_monthly numeric, active boolean NOT NULL DEFAULT true);
    CREATE TABLE memberships (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), plan text, status text);
    INSERT INTO account_locks (email) VALUES ('a@x.test');
    INSERT INTO auth_events (email) VALUES ('a@x.test');
    INSERT INTO booking_calendar_mirrors (booking_id) VALUES ('b1');
    INSERT INTO membership_plans VALUES ('essential', 'Essential', 90, true), ('old', 'Old', 50, false);
    INSERT INTO memberships (plan, status) VALUES ('essential', 'active');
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
      /^-- (NOT APPLIED YET|APPLIED to the live database on 2026-\d\d-\d\d)/,
    );
  });
});

describe("the three tables only the server uses", () => {
  for (const table of [
    "account_locks",
    "auth_events",
    "booking_calendar_mirrors",
  ]) {
    test(`${table}: no browser role reads a row or writes one`, async () => {
      for (const user of ["anon", ADMIN, CLIENT] as const) {
        expect(await as(user, () => rows(`SELECT * FROM ${table}`))).toEqual(
          [],
        );
        expect(
          await as(user, () =>
            sqlstate(() => db.query(`INSERT INTO ${table} DEFAULT VALUES`)),
          ),
        ).toBe("42501");
        expect(
          await as(user, () =>
            sqlstate(() => db.query(`DELETE FROM ${table}`)),
          ),
        ).toBe("42501");
      }
      // The owner (the server's side) still sees its row.
      expect(await rows(`SELECT * FROM ${table}`)).toHaveLength(1);
    });
  }
});

describe("membership_plans", () => {
  test("the public page and the checkout read the active plans, and only those", async () => {
    for (const user of ["anon", CLIENT] as const) {
      expect(
        await as(user, () => rows("SELECT id FROM membership_plans")),
      ).toEqual([{ id: "essential" }]);
    }
  });

  test("the team reads them all (Settings lists the inactive ones too)", async () => {
    for (const user of [ADMIN, STAFF, PARTNER]) {
      expect(
        await as(user, () =>
          rows("SELECT id FROM membership_plans ORDER BY id"),
        ),
      ).toEqual([{ id: "essential" }, { id: "old" }]);
    }
  });

  test("only an administrator changes a plan (the Settings modal)", async () => {
    const raise = (user: string) =>
      as(user, () =>
        affected(
          "UPDATE membership_plans SET price_monthly = price_monthly + 1 WHERE id = 'essential'",
        ),
      );
    expect(await raise(ADMIN)).toBe(1);
    expect(await raise(STAFF)).toBe(0);
    expect(await raise(CLIENT)).toBe(0);
    expect(
      await as("anon", () =>
        sqlstate(() =>
          db.query("UPDATE membership_plans SET price_monthly = 0"),
        ),
      ),
    ).toBe("42501");
  });

  test("nobody creates or deletes a plan from a browser", async () => {
    for (const user of ["anon", ADMIN] as const) {
      expect(
        await as(user, () =>
          sqlstate(() =>
            db.query(
              "INSERT INTO membership_plans (id, label) VALUES ('x', 'X')",
            ),
          ),
        ),
      ).toBe("42501");
      expect(
        await as(user, () =>
          sqlstate(() => db.query("DELETE FROM membership_plans")),
        ),
      ).toBe("42501");
    }
  });
});

describe("memberships", () => {
  test("admin and staff read them (subscriptions, transactions); a client, a partner and the public key do not", async () => {
    for (const user of [ADMIN, STAFF]) {
      expect(
        await as(user, () => rows("SELECT id FROM memberships")),
      ).toHaveLength(1);
    }
    for (const user of ["anon", CLIENT, PARTNER] as const) {
      expect(await as(user, () => rows("SELECT id FROM memberships"))).toEqual(
        [],
      );
    }
  });

  test("admin and staff create one (subscriptions/new) and read it back; nobody else does", async () => {
    for (const user of [ADMIN, STAFF]) {
      expect(
        await as(user, () =>
          rows(
            "INSERT INTO memberships (plan, status) VALUES ('essential', 'active') RETURNING id",
          ),
        ),
      ).toHaveLength(1);
    }
    for (const user of ["anon", CLIENT, PARTNER] as const) {
      expect(
        await as(user, () =>
          sqlstate(() =>
            db.query(
              "INSERT INTO memberships (plan, status) VALUES ('essential', 'active')",
            ),
          ),
        ),
      ).toBe("42501");
    }
  });

  test("nobody changes or deletes one from a browser", async () => {
    for (const user of ["anon", ADMIN] as const) {
      expect(
        await as(user, () =>
          sqlstate(() => db.query("UPDATE memberships SET status = 'x'")),
        ),
      ).toBe("42501");
      expect(
        await as(user, () =>
          sqlstate(() => db.query("DELETE FROM memberships")),
        ),
      ).toBe("42501");
    }
  });
});
