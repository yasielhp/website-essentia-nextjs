import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fakeCouponDb, TABLE_COLUMNS } from "./fake-coupon-db";

/**
 * The fake database is what every coupon test of the judge, the facts and the
 * preview stands on (the coupon tables are in the live database since
 * 2026-11-28, and a test never touches it). This file is what keeps the fake
 * honest: its column lists against the
 * migration's text, and its refusal of a column that does not exist.
 */

const MIGRATION = readFileSync(
  path.join(process.cwd(), "insforge/migrations/20261128_coupons.sql"),
  "utf8",
);

/**
 * The columns a `CREATE TABLE IF NOT EXISTS <table> ( ... );` block declares:
 * the lines indented by exactly two spaces that open with a lower-case word
 * (constraints are upper case, their continuations indented deeper).
 */
function migrationColumns(table: string): string[] {
  const start = MIGRATION.indexOf(`CREATE TABLE IF NOT EXISTS ${table} (`);
  expect(start).toBeGreaterThan(-1);
  const end = MIGRATION.indexOf("\n);", start);
  expect(end).toBeGreaterThan(start);
  return MIGRATION.slice(start, end)
    .split("\n")
    .flatMap((line) => {
      const match = /^ {2}([a-z_][a-z0-9_]*) /.exec(line);
      return match ? [match[1]!] : [];
    });
}

describe("the fake's column lists against the migration", () => {
  test("coupons: the same columns, no more and no fewer", () => {
    expect([...TABLE_COLUMNS.coupons!].sort()).toEqual(
      migrationColumns("coupons").sort(),
    );
  });

  test("coupon_redemptions: the same columns, no more and no fewer", () => {
    expect([...TABLE_COLUMNS.coupon_redemptions!].sort()).toEqual(
      migrationColumns("coupon_redemptions").sort(),
    );
  });

  test("bookings gains the one column the migration adds", () => {
    expect(MIGRATION).toContain(
      "ALTER TABLE bookings\n  ADD COLUMN IF NOT EXISTS coupon_id uuid",
    );
    expect(TABLE_COLUMNS.bookings).toContain("coupon_id");
  });

  test("the parser reads what it should (a guard on this very test)", () => {
    expect(migrationColumns("coupons")).toContain("max_per_client");
    expect(migrationColumns("coupon_redemptions")).toContain("booking_id");
    expect(migrationColumns("coupons")).not.toContain("CONSTRAINT");
  });
});

describe("the fake refuses what Postgres would", () => {
  const ask = async (
    table: string,
    build: (query: any) => PromiseLike<{ data: unknown; error: unknown }>, // eslint-disable-line @typescript-eslint/no-explicit-any
    tables: Parameters<typeof fakeCouponDb>[0] = {},
  ) => build(fakeCouponDb(tables).db.from(table));

  test("a column that exists is read", async () => {
    const { data, error } = await ask(
      "coupons",
      (q) => q.select("id, code, active").eq("code", "A"),
      { coupons: [{ id: "1", code: "A", active: true }] },
    );
    expect(error).toBeNull();
    expect(data).toHaveLength(1);
  });

  test("`select *` is accepted", async () => {
    const { error } = await ask("coupons", (q) => q.select("*"), {
      coupons: [],
    });
    expect(error).toBeNull();
  });

  test("a column the table does not have is an error, in a select", async () => {
    const { data, error } = await ask("coupons", (q) =>
      q.select("id, discount_percent"),
    );
    expect(data).toBeNull();
    expect(error).toMatchObject({
      message: expect.stringContaining("discount_percent"),
    });
  });

  test("and in a filter or an order", async () => {
    for (const build of [
      (q: any) => q.select("id").eq("percent", 1), // eslint-disable-line @typescript-eslint/no-explicit-any
      (q: any) => q.select("id").ilike("mail", "%x%"), // eslint-disable-line @typescript-eslint/no-explicit-any
      (q: any) => q.select("id").order("position", { ascending: true }), // eslint-disable-line @typescript-eslint/no-explicit-any
    ]) {
      const { error } = await ask("contacts", build);
      expect(error).toMatchObject({
        message: expect.stringContaining("does not exist"),
      });
    }
  });

  test("a column of the embedded table is checked too", async () => {
    const { error } = await ask(
      "coupon_redemptions",
      (q) => q.select("booking_id, bookings(state)"),
      { coupon_redemptions: [] },
    );
    expect(error).toMatchObject({
      message: expect.stringContaining("bookings.state"),
    });
  });

  test("a table the fake has no list for is not checked", async () => {
    const { error } = await ask(
      "app_settings",
      (q) => q.select("whatever"),
      {},
    );
    expect(error).toBeNull();
  });
});

describe("the embedded booking of a redemption", () => {
  const read = async (redemption: Record<string, unknown>) => {
    const { db } = fakeCouponDb({
      coupon_redemptions: [{ id: "r-1", booking_id: "bk-1", ...redemption }],
      bookings: [{ id: "bk-1", status: "confirmed" }],
    });
    const { data } = await db
      .from("coupon_redemptions")
      .select("booking_id, email, bookings(status)");
    return (data as { bookings: unknown }[])[0]!.bookings;
  };

  test("found by booking_id, as an object, when the row carries none", async () => {
    expect(await read({})).toEqual({ status: "confirmed" });
  });

  test("a booking that is not there is null", async () => {
    const { db } = fakeCouponDb({
      coupon_redemptions: [{ id: "r-1", booking_id: "bk-9" }],
      bookings: [],
    });
    const { data } = await db
      .from("coupon_redemptions")
      .select("booking_id, bookings(status)");
    expect((data as { bookings: unknown }[])[0]!.bookings).toBeNull();
  });

  test("a row that carries its own `bookings` gets exactly that: an array, an empty one, null or an object", async () => {
    expect(await read({ bookings: [{ status: "cancelled" }] })).toEqual([
      { status: "cancelled" },
    ]);
    expect(await read({ bookings: [] })).toEqual([]);
    expect(await read({ bookings: null })).toBeNull();
    expect(await read({ bookings: { status: "pending" } })).toEqual({
      status: "pending",
    });
  });
});
