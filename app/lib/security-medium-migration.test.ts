import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

/**
 * `insforge/migrations/20261226_security_medium.sql`, applied as it is (twice)
 * to a Postgres in memory, over the policies and grants the live database had
 * on 2026-12-25. Each query runs as `authenticated`, as the API does.
 */
const source = readFileSync(
  join(
    import.meta.dir,
    "..",
    "..",
    "insforge",
    "migrations",
    "20261226_security_medium.sql",
  ),
  "utf8",
);

const PARTNER = "00000000-0000-4000-8000-000000000001";
const REMOVED = "00000000-0000-4000-8000-000000000002";
const STAFF = "00000000-0000-4000-8000-000000000003";

let db: PGlite;

async function as<T>(
  who: string | null,
  sql: string,
  role = "authenticated",
): Promise<T[]> {
  await db.exec(`SET test.uid = '${who ?? ""}'; SET ROLE ${role};`);
  try {
    return (await db.query<T>(sql)).rows;
  } finally {
    await db.exec("RESET ROLE");
  }
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
    GRANT USAGE ON SCHEMA auth, public TO anon, authenticated, service_role;
    CREATE TABLE profiles (
      id uuid PRIMARY KEY, role text, full_name text,
      google_access_token text, google_refresh_token text,
      google_token_expires_at timestamptz, google_connected_email text
    );
    CREATE FUNCTION get_user_role(user_id uuid) RETURNS text
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS
      $$ SELECT role FROM profiles WHERE id = user_id AND id = auth.uid() $$;
    ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own ON profiles FOR SELECT TO authenticated USING (id = auth.uid());
    CREATE POLICY own_update ON profiles FOR UPDATE TO authenticated
      USING (id = auth.uid()) WITH CHECK (id = auth.uid());
    CREATE POLICY team ON profiles FOR SELECT TO authenticated
      USING (get_user_role(auth.uid()) = ANY (ARRAY['admin','staff']));
    GRANT SELECT, INSERT, UPDATE, DELETE ON profiles TO anon, authenticated, service_role;
    CREATE TABLE bookings (id int PRIMARY KEY, partner_id uuid);
    ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;
    CREATE POLICY partners_read_own_bookings ON bookings
      FOR SELECT TO authenticated USING (partner_id = auth.uid());
    GRANT SELECT ON bookings TO anon, authenticated;
    INSERT INTO profiles (id, role, full_name, google_refresh_token) VALUES
      ('${PARTNER}', 'partner', 'Eva', NULL),
      ('${REMOVED}', 'contact', 'Leo', NULL),
      ('${STAFF}', 'staff', 'Ana', 'secret');
    INSERT INTO bookings VALUES (1, '${PARTNER}'), (2, '${REMOVED}');
  `);
});

afterAll(() => db.close());

describe("the migration of the audit's medium findings", () => {
  test("before it, both leaks are there", async () => {
    expect(await as(REMOVED, "SELECT id FROM bookings")).toEqual([{ id: 2 }]);
    expect(
      await as(
        STAFF,
        "SELECT google_refresh_token AS t FROM profiles WHERE full_name = 'Ana'",
      ),
    ).toEqual([{ t: "secret" }]);
  });

  test("after it, a partner whose access was removed reads no booking; a partner reads hers", async () => {
    await db.exec(source);
    await db.exec(source);
    expect(await as(REMOVED, "SELECT id FROM bookings")).toEqual([]);
    expect(await as(PARTNER, "SELECT id FROM bookings")).toEqual([{ id: 1 }]);
  });

  test("nobody reads or writes a Google token with a session; the rest works, and the server reads all", async () => {
    for (const column of [
      "google_access_token",
      "google_refresh_token",
      "google_token_expires_at",
    ]) {
      await expect(as(STAFF, `SELECT ${column} FROM profiles`)).rejects.toThrow(
        /permission denied/,
      );
      await expect(
        as(STAFF, `UPDATE profiles SET ${column} = NULL`),
      ).rejects.toThrow(/permission denied/);
    }
    expect(
      await as(
        STAFF,
        "SELECT id, role, full_name, google_connected_email FROM profiles",
      ),
    ).toHaveLength(3);
    await as(
      STAFF,
      `UPDATE profiles SET full_name = 'Ana B' WHERE id = '${STAFF}'`,
    );
    // The public blog names the author through this table: no error, no row.
    expect(await as(null, "SELECT full_name FROM profiles", "anon")).toEqual(
      [],
    );
    expect(
      await as(
        null,
        "SELECT google_refresh_token AS t FROM profiles WHERE full_name = 'Ana B'",
        "service_role",
      ),
    ).toEqual([{ t: "secret" }]);
  });

  test("the public form's shared brake is the server's alone", async () => {
    await as(
      null,
      "INSERT INTO public_holds (caller) VALUES ('hash')",
      "service_role",
    );
    for (const role of ["anon", "authenticated"]) {
      await expect(
        as(STAFF, "SELECT * FROM public_holds", role),
      ).rejects.toThrow(/permission denied/);
    }
  });
});
