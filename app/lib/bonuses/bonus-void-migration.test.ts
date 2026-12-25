import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

/**
 * `insforge/migrations/20261225_bonus_void.sql`, applied as it is (twice) to a
 * Postgres in memory over stand-ins of the columns it touches.
 */
const source = readFileSync(
  join(
    import.meta.dir,
    "..",
    "..",
    "..",
    "insforge",
    "migrations",
    "20261225_bonus_void.sql",
  ),
  "utf8",
);

const LIVE = "00000000-0000-4000-8000-000000000001";
const VOIDED = "00000000-0000-4000-8000-000000000002";

let db: PGlite;

const book = (id: number, status: string, bonus: string | null) =>
  db.query("INSERT INTO bookings (id, status, bonus_id) VALUES ($1, $2, $3)", [
    id,
    status,
    bonus,
  ]);
const set = (id: number, assignment: string) =>
  db.query(`UPDATE bookings SET ${assignment} WHERE id = ${id}`);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (id uuid PRIMARY KEY);
    CREATE TABLE contact_bonuses (id uuid PRIMARY KEY);
    CREATE TABLE bookings (id int PRIMARY KEY, status text, bonus_id uuid);
    INSERT INTO contact_bonuses VALUES ('${LIVE}'), ('${VOIDED}');
  `);
  await db.exec(source);
  await db.exec(source);
  await book(1, "confirmed", VOIDED);
  await book(2, "cancelled", VOIDED);
  await book(3, "confirmed", null);
  await db.query("UPDATE contact_bonuses SET voided_at = now() WHERE id = $1", [
    VOIDED,
  ]);
});

afterAll(() => db.close());

describe("the voided bonus migration", () => {
  test("nothing new is drawn from a voided bonus", async () => {
    await expect(book(4, "confirmed", VOIDED)).rejects.toThrow("bonus_voided");
    await expect(set(3, `bonus_id = '${VOIDED}'`)).rejects.toThrow(
      "bonus_voided",
    );
    await expect(set(2, "status = 'confirmed'")).rejects.toThrow(
      "bonus_voided",
    );
  });

  test("a booking it already covers is moved, completed, cancelled or freed", async () => {
    await set(1, "status = 'completed'");
    await set(1, `status = 'cancelled', bonus_id = '${VOIDED}'`);
    await set(1, "bonus_id = NULL, status = 'confirmed'");
    await set(2, "status = 'cancelled'");
  });

  test("a bonus that stands is drawn from as before", async () => {
    await book(5, "confirmed", LIVE);
    await set(3, `bonus_id = '${LIVE}'`);
    await set(5, "status = 'cancelled'");
    await set(5, "status = 'confirmed'");
  });
});
