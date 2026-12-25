import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

/**
 * `insforge/migrations/20261227_gift_treatment_change.sql`, applied as it is
 * (twice) to a Postgres in memory over the real `gift_cards` migrations, and
 * called as the server does (`service_role`).
 */
const DIR = join(import.meta.dir, "..", "..", "..", "insforge", "migrations");
const file = (name: string) => readFileSync(join(DIR, name), "utf8");

const CARD = "99999999-9999-4999-8999-999999999999";
const DRIP = "11111111-1111-4111-8111-111111111111";
const ESPIRA = "11111111-1111-4111-8111-222222222222";
const AURUM = "11111111-1111-4111-8111-333333333333";
const MEMBER = "55555555-5555-4555-8555-555555555555";

let db: PGlite;

async function change(
  to: { tier: string; name: string; price: number },
  extra: number,
  method: string | null,
  from = DRIP,
  id = CARD,
): Promise<string> {
  await db.exec("SET ROLE service_role");
  try {
    const { rows } = await db.query<{ answer: string }>(
      `SELECT change_gift_treatment($1, $2, $3, 'manual-therapies', $4, 60, $5, $6, $7, $8) AS answer`,
      [id, from, to.tier, to.name, to.price, extra, method, MEMBER],
    );
    return rows[0]!.answer;
  } finally {
    await db.exec("RESET ROLE; SET ROLE app_owner");
  }
}
const espira = { tier: ESPIRA, name: "Espira", price: 7000 };
const aurum = { tier: AURUM, name: "Aurum", price: 15000 };

const card = async () =>
  (
    await db.query<Record<string, unknown>>(
      "SELECT tier_id, service_id, treatment_name, treatment_minutes, price_cents, amount_paid_cents, status FROM gift_cards",
    )
  ).rows[0]!;
const changes = async () =>
  (
    await db.query<Record<string, unknown>>(
      "SELECT from_name, to_name, extra_cents, paid_method, created_by FROM gift_card_changes ORDER BY created_at",
    )
  ).rows;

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
      GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA public
      GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (id uuid PRIMARY KEY);
    INSERT INTO auth.users VALUES ('${MEMBER}');
    GRANT USAGE ON SCHEMA auth TO app_owner;
    GRANT REFERENCES ON auth.users TO app_owner;
    SET ROLE app_owner;
    CREATE TABLE service_tiers (id uuid PRIMARY KEY, label text);
    INSERT INTO service_tiers VALUES
      ('${DRIP}', 'Suero'), ('${ESPIRA}', 'Espira'), ('${AURUM}', 'Aurum');
    CREATE TABLE bookings (id uuid PRIMARY KEY);
  `);
  await db.exec(file("20261207_gift_cards.sql"));
  await db.exec(file("20261225_gift_cards_desk.sql"));
  const source = file("20261227_gift_treatment_change.sql");
  await db.exec(source);
  await db.exec(source);
}, 60_000);

beforeEach(async () => {
  await db.exec(`
    RESET ROLE; SET ROLE app_owner;
    DELETE FROM gift_cards;
    INSERT INTO gift_cards (id, tier_id, service_id, treatment_name, treatment_minutes,
      price_cents, sender_name, sender_email, recipient_name, recipient_email,
      locale, redsys_order, code, status, amount_paid_cents, paid_at, expires_at)
    VALUES ('${CARD}', '${DRIP}', 'intravenous-therapy', 'Suero', 45, 12000, 'Ana',
      'ana@example.test', 'Lucía', 'lucia@example.test', 'es', '12345678G001',
      'ESS-ABCDEFGH', 'delivered', 12000, now(), (now() AT TIME ZONE 'Atlantic/Canary')::date);
  `);
});

afterAll(async () => {
  await db.close();
});

describe("changing what a card gives", () => {
  test("a dearer one: the card moves, its sale stays as it was, and the difference is written with its means", async () => {
    expect(await change(aurum, 3000, "cash")).toBe("ok");
    expect(await card()).toEqual({
      tier_id: AURUM,
      service_id: "manual-therapies",
      treatment_name: "Aurum",
      treatment_minutes: 60,
      price_cents: 12000,
      amount_paid_cents: 12000,
      status: "delivered",
    });
    expect(await changes()).toEqual([
      {
        from_name: "Suero",
        to_name: "Aurum",
        extra_cents: 3000,
        paid_method: "cash",
        created_by: MEMBER,
      },
    ]);
  });

  test("a second press changes nothing and collects nothing twice", async () => {
    expect(await change(aurum, 3000, "cash")).toBe("ok");
    expect(await change(aurum, 3000, "cash")).toBe("changed");
    expect(await changes()).toHaveLength(1);
  });

  test("a cheaper one collects nothing, and the card keeps its worth for the next", async () => {
    expect(await change(espira, 0, "cash")).toBe("ok");
    expect((await changes())[0]).toMatchObject({
      extra_cents: 0,
      paid_method: null,
    });
    expect(await change(aurum, 8000, "card", ESPIRA)).toBe("changed");
    expect(await change(aurum, 3000, "card", ESPIRA)).toBe("ok");
    // What was added is its worth too: going back and forth costs nothing.
    expect(await change(espira, 0, null, AURUM)).toBe("ok");
    expect(await change(aurum, 0, null, ESPIRA)).toBe("ok");
  });

  test("a difference nobody says how was paid, or another than the one shown, is refused", async () => {
    expect(await change(aurum, 3000, null)).toBe("no_method");
    expect(await change(aurum, 0, null)).toBe("changed");
    expect(await changes()).toEqual([]);
    expect((await card()).tier_id).toBe(DRIP);
  });

  test("only a live card", async () => {
    expect(await change(aurum, 3000, "cash", DRIP, MEMBER)).toBe("not_found");
    await db.exec("UPDATE gift_cards SET status = 'cancelled'");
    expect(await change(aurum, 3000, "cash")).toBe("not_editable");
    await db.exec(
      "UPDATE gift_cards SET status = 'paid', expires_at = expires_at - 1",
    );
    expect(await change(aurum, 3000, "cash")).toBe("expired");
  });

  test("the table and the function are the server's alone, with no delete", async () => {
    const { rows } = await db.query(`
      SELECT r AS role,
        has_table_privilege(r, 'gift_card_changes', 'SELECT') AS read,
        has_table_privilege(r, 'gift_card_changes', 'DELETE') AS erase,
        has_function_privilege(r, (SELECT oid FROM pg_proc WHERE proname = 'change_gift_treatment'), 'EXECUTE') AS run
      FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r`);
    expect(rows).toEqual([
      { role: "anon", read: false, erase: false, run: false },
      { role: "authenticated", read: false, erase: false, run: false },
      { role: "service_role", read: true, erase: false, run: true },
    ]);
  });
});
