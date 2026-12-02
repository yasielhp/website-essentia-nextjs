import { describe, expect, test } from "bun:test";
import {
  assertReadOnlySql,
  connectBun,
  readOnlyGuard,
  rowsOf,
  type BunSqlLike,
  type Db,
} from "./db";

/** A recording stand-in for Bun.SQL: what the real client would be asked, in order. */
function fakeSql(answers: unknown[]) {
  const calls: string[] = [];
  const make = (): BunSqlLike => {
    const sql: BunSqlLike = {
      async unsafe(text, params) {
        calls.push(
          params === undefined
            ? `unsafe(${text})`
            : `unsafe(${text}, ${JSON.stringify(params)})`,
        );
        return answers.shift();
      },
      begin: (async (a: unknown, b?: unknown) => {
        const fn = (typeof a === "function" ? a : b) as (
          tx: BunSqlLike,
        ) => Promise<unknown>;
        calls.push(
          typeof a === "string" ? `begin(${JSON.stringify(a)})` : "begin()",
        );
        try {
          const out = await fn(make());
          calls.push("commit");
          return out;
        } catch (error) {
          calls.push("rollback");
          throw error;
        }
      }) as BunSqlLike["begin"],
      async close() {
        calls.push("close");
      },
    };
    return sql;
  };
  return { make, calls };
}

describe("connectBun over a recording fake (the real Bun.SQL is not reached)", () => {
  test("text without parameters goes to unsafe(text) alone, with parameters to unsafe(text, params)", async () => {
    const f = fakeSql([[{ a: 1 }], [{ b: 2 }]]);
    const db = await connectBun("postgres://u:p@h/db", f.make);
    expect(await db.query("SELECT 1 AS a")).toEqual([{ a: 1 }]);
    expect(await db.query("SELECT $1::int AS b", [2])).toEqual([{ b: 2 }]);
    expect(f.calls).toEqual([
      "unsafe(SELECT 1 AS a)",
      "unsafe(SELECT $1::int AS b, [2])",
    ]);
  });

  test("readOnly opens begin('read only') and transaction opens a plain begin; both commit or roll back", async () => {
    const f = fakeSql([[], []]);
    const db = await connectBun("postgres://u:p@h/db", f.make);
    await db.readOnly((tx) => tx.query("SHOW transaction_read_only"));
    await db.transaction((tx) => tx.query("SELECT 1"));
    await expect(
      db.transaction(async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(f.calls).toEqual([
      'begin("read only")',
      "unsafe(SHOW transaction_read_only)",
      "commit",
      "begin()",
      "unsafe(SELECT 1)",
      "commit",
      "begin()",
      "rollback",
    ]);
  });

  test("a transaction cannot be nested and close reaches the client", async () => {
    const f = fakeSql([[]]);
    const db = await connectBun("postgres://u:p@h/db", f.make);
    await db.transaction(async (tx) => {
      expect(() => tx.transaction(async () => 1)).toThrow(/nested/);
      expect(() => tx.readOnly(async () => 1)).toThrow(/nested/);
    });
    await db.close();
    expect(f.calls.at(-1)).toBe("close");
  });
});

describe("rowsOf", () => {
  test("one statement: the rows; several statements: the last result's rows", () => {
    expect(rowsOf([{ a: 1 }, { a: 2 }])).toEqual([{ a: 1 }, { a: 2 }]);
    expect(rowsOf([])).toEqual([]);
    expect(rowsOf([[], [{ a: 3 }]])).toEqual([{ a: 3 }]);
    expect(rowsOf([[{ a: 1 }], []])).toEqual([]);
  });
});

describe("the read-only guard", () => {
  test("lets reads and the session settings of the collector through, refuses everything else", () => {
    for (const ok of [
      "SELECT 1",
      " with x as (select 1) select * from x",
      "SHOW transaction_read_only",
      "SET LOCAL search_path TO pg_catalog, public",
      "SET LOCAL TIME ZONE 'UTC'",
      "SET TRANSACTION READ ONLY",
    ]) {
      expect(() => assertReadOnlySql(ok)).not.toThrow();
    }
    for (const bad of [
      "INSERT INTO t VALUES (1)",
      "UPDATE t SET a = 1",
      "DELETE FROM t",
      "DROP TABLE t",
      "SET ROLE postgres",
      "SET LOCAL ROLE postgres",
      "COMMIT",
      "BEGIN READ WRITE",
      "CREATE TABLE t (a int)",
      "SELECT 1; DROP TABLE t".replace("SELECT 1; ", "-- x\n"),
    ]) {
      expect(() => assertReadOnlySql(bad)).toThrow(/read-only session/);
    }
  });

  test("the guard forwards reads, blocks writes and refuses nested transactions", async () => {
    const seen: string[] = [];
    const inner: Db = {
      query: async (text) => {
        seen.push(text);
        return [];
      },
      transaction: async () => {
        throw new Error("unused");
      },
      readOnly: async () => {
        throw new Error("unused");
      },
      close: async () => {},
    };
    const g = readOnlyGuard(inner);
    await g.query("SELECT 1");
    expect(() => g.query("DELETE FROM t")).toThrow(/refusing/);
    expect(() => g.transaction(async () => 1)).toThrow(/nested/);
    expect(seen).toEqual(["SELECT 1"]);
  });
});
