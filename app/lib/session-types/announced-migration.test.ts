import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

/**
 * `insforge/migrations/20261225_tier_announced_minutes.sql`, applied twice to
 * a Postgres in memory whose `service_tiers` is granted by table, as the live
 * one is: the browser's roles read the new column, the service key writes it.
 */
const source = readFileSync(
  join(
    import.meta.dir,
    "../../../insforge/migrations/20261225_tier_announced_minutes.sql",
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
    CREATE TABLE public.service_tiers (id int PRIMARY KEY, duration_minutes int);
    GRANT SELECT ON public.service_tiers TO anon, authenticated;
    GRANT SELECT, UPDATE ON public.service_tiers TO service_role;
    INSERT INTO public.service_tiers VALUES (1, 150), (2, NULL);
  `);
  await db.exec(source);
  await db.exec(source);
});

afterAll(async () => {
  await db.close();
});

const update = async (id: number, minutes: number | null) => {
  try {
    await db.query(
      "UPDATE public.service_tiers SET announced_minutes = $1 WHERE id = $2",
      [minutes, id],
    );
    return "ok";
  } catch (error) {
    return (error as { code?: string }).code;
  }
};

describe("20261225_tier_announced_minutes", () => {
  test("says on its first line when it was applied", () => {
    expect(source).toMatch(/^-- APPLIED to the live database on 2026-12-25 /);
  });

  test("the column starts empty: no row changes", async () => {
    const { rows } = await db.query(
      "SELECT count(*)::int AS n FROM public.service_tiers WHERE announced_minutes IS NOT NULL",
    );
    expect(rows).toEqual([{ n: 0 }]);
  });

  test("the service key sets and clears it, the public key reads it", async () => {
    await db.exec("SET ROLE service_role");
    expect(await update(1, 120)).toBe("ok");
    expect(await update(1, 150)).toBe("ok");
    expect(await update(1, null)).toBe("ok");
    await db.exec("RESET ROLE; SET ROLE anon");
    const { rows } = await db.query(
      "SELECT announced_minutes FROM public.service_tiers WHERE id = 1",
    );
    expect(rows).toEqual([{ announced_minutes: null }]);
    await db.exec("RESET ROLE");
  });

  test("longer than the reserved one, zero, or with nothing reserved is refused", async () => {
    expect(await update(1, 151)).toBe("23514");
    expect(await update(1, 0)).toBe("23514");
    expect(await update(2, 60)).toBe("23514");
  });
});
