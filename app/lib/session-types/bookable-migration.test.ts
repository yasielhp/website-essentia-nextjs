import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

/**
 * `insforge/migrations/20261225_tier_bookable.sql`, applied twice to a
 * Postgres in memory whose `service_tiers` is granted by table, as the live
 * one is: every session type starts bookable, the public key reads the column
 * and only the service key writes it.
 */
const source = readFileSync(
  join(
    import.meta.dir,
    "../../../insforge/migrations/20261225_tier_bookable.sql",
  ),
  "utf8",
);

let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role BYPASSRLS;
    CREATE TABLE public.service_tiers (id int PRIMARY KEY, active boolean);
    GRANT SELECT ON public.service_tiers TO anon, authenticated;
    GRANT SELECT, UPDATE ON public.service_tiers TO service_role;
    INSERT INTO public.service_tiers VALUES (1, true), (2, false);
  `);
  await db.exec(source);
});

afterAll(async () => {
  await db.close();
});

describe("20261225_tier_bookable", () => {
  test("says on its first line whether it was applied", () => {
    expect(source).toMatch(/^-- (NOT APPLIED YET\.|APPLIED to the live )/);
  });

  test("every session type starts bookable, and one switched off survives a second run", async () => {
    const read = async () =>
      (
        await db.query<{ id: number; bookable: boolean }>(
          "SELECT id, bookable FROM public.service_tiers ORDER BY id",
        )
      ).rows.map((row) => row.bookable);
    expect(await read()).toEqual([true, true]);
    await db.exec(
      "UPDATE public.service_tiers SET bookable = false WHERE id = 2",
    );
    await db.exec(source);
    expect(await read()).toEqual([true, false]);
  });

  test("read by the public key, written by the service key alone", async () => {
    const may = async (role: string, what: string) =>
      (
        await db.query<{ may: boolean }>(
          "SELECT has_column_privilege($1, 'public.service_tiers', 'bookable', $2) AS may",
          [role, what],
        )
      ).rows[0]!.may;
    expect(await may("anon", "SELECT")).toBe(true);
    expect(await may("service_role", "UPDATE")).toBe(true);
    expect(await may("anon", "UPDATE")).toBe(false);
    expect(await may("authenticated", "UPDATE")).toBe(false);
  });
});
