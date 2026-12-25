import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

/**
 * `insforge/migrations/20261225_free_payments.sql`, applied as it is (twice) to
 * a Postgres in memory over stand-ins of the three tables with the CHECKs they
 * have today, written inline as their migrations write them (so their names are
 * Postgres' own).
 */
const source = readFileSync(
  join(
    import.meta.dir,
    "..",
    "..",
    "..",
    "insforge",
    "migrations",
    "20261225_free_payments.sql",
  ),
  "utf8",
);

let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE TABLE bookings (payment_mode text);
    ALTER TABLE bookings ADD CONSTRAINT bookings_payment_mode_check
      CHECK (payment_mode IS NULL OR payment_mode IN ('deposit','full','bonus','gift','none'));
    CREATE TABLE contact_bonuses (
      paid_method text CHECK (paid_method IS NULL OR paid_method IN ('cash','card','transfer','online','other'))
    );
    CREATE TABLE gift_cards (
      paid_method text CONSTRAINT gift_cards_paid_method_check
        CHECK (paid_method IS NULL OR paid_method IN ('cash','card','transfer','other'))
    );
  `);
});

afterAll(() => db.close());

const inserts = [
  ["bookings", "payment_mode"],
  ["contact_bonuses", "paid_method"],
  ["gift_cards", "paid_method"],
] as const;

describe("the «Gratis» migration", () => {
  test("before it, the database refuses `free`", async () => {
    for (const [table, column] of inserts) {
      await expect(
        db.query(`INSERT INTO ${table} (${column}) VALUES ('free')`),
      ).rejects.toThrow(/check constraint/);
    }
  });

  test("after it, `free` is taken, the old words still are, and nothing else", async () => {
    await db.exec(source);
    await db.exec(source);
    for (const [table, column] of inserts) {
      await db.query(
        `INSERT INTO ${table} (${column}) VALUES ('free'), (NULL)`,
      );
      await expect(
        db.query(`INSERT INTO ${table} (${column}) VALUES ('gratis')`),
      ).rejects.toThrow(/check constraint/);
    }
    await db.query("INSERT INTO bookings VALUES ('gift'), ('bonus')");
    await db.query("INSERT INTO contact_bonuses VALUES ('online')");
  });
});
