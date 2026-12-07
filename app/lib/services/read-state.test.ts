import { describe, expect, test } from "bun:test";
import { readServiceState, readServiceStates } from "@/lib/services/read-state";
import { ALL_SERVICES_ON } from "@/lib/services/state";

/**
 * The reads behind the two switches of a service. What is under test is WHAT
 * they ask the database for (the three services, their two columns, nothing
 * else), that a database without the new column is asked again without it and
 * shows every service, and that a database that cannot be read is an error for
 * the caller of the public site and `"failed"` for the caller that decides:
 * never "all on" passed off as an answer.
 */

type Row = { id: string; active: boolean; visible?: boolean };

const MISSING_COLUMN = {
  code: "42703",
  message: "column service_settings.visible does not exist",
};

type Read = { table: string; columns: string; filter: [string, unknown] };

/**
 * `column` is whether the table has `visible` yet; `failure` is how every read
 * goes wrong (or, with `failOnlyRetry`, only the one made without the column).
 */
function fakeDb(
  rows: Row[],
  {
    column = true,
    failure = null,
    failOnlyRetry = false,
  }: {
    column?: boolean;
    failure?: "error" | "throw" | null;
    failOnlyRetry?: boolean;
  } = {},
) {
  const reads: Read[] = [];
  const db = {
    from(table: string) {
      let columns = "";
      const answer = (keep: (row: Row) => boolean, one: boolean) => {
        const asksVisible = /\bvisible\b/.test(columns);
        const failsNow = failure !== null && (!failOnlyRetry || !asksVisible);
        if (failsNow && failure === "throw") {
          return Promise.reject(new Error("boom"));
        }
        if (failsNow) {
          return Promise.resolve({ data: null, error: { message: "boom" } });
        }
        if (asksVisible && !column) {
          return Promise.resolve({ data: null, error: MISSING_COLUMN });
        }
        // Only the columns asked for, as the database answers.
        const wanted = columns.split(",").map((name) => name.trim());
        const found = rows
          .filter(keep)
          .map((row) =>
            Object.fromEntries(
              wanted.map((name) => [
                name,
                (row as Record<string, unknown>)[name],
              ]),
            ),
          );
        return Promise.resolve({
          data: one ? (found[0] ?? null) : found,
          error: null,
        });
      };
      const chain = {
        select(wanted: string) {
          columns = wanted;
          return chain;
        },
        in(name: string, values: unknown[]) {
          reads.push({ table, columns, filter: [name, values] });
          return answer((row) => values.includes(row.id), false);
        },
        eq(name: string, value: unknown) {
          reads.push({ table, columns, filter: [name, value] });
          return {
            maybeSingle: () => answer((row) => row.id === value, true),
          };
        },
      };
      return chain;
    },
  };
  return { db: db as never, reads };
}

const THREE: Row[] = [
  { id: "manual-therapies", active: true, visible: true },
  { id: "facial-therapies", active: false, visible: true },
  { id: "intravenous-therapy", active: true, visible: false },
];

describe("readServiceStates", () => {
  test("each service is what its two columns say: on, not bookable, hidden", async () => {
    const { db } = fakeDb(THREE);
    expect(await readServiceStates(db)).toEqual({
      "manual-therapies": { active: true, visible: true },
      "facial-therapies": { active: false, visible: true },
      "intravenous-therapy": { active: true, visible: false },
    });
  });

  test("only the three services are asked for, and of each only its id and its two switches", async () => {
    const { db, reads } = fakeDb(THREE);
    await readServiceStates(db);
    expect(reads).toEqual([
      {
        table: "service_settings",
        columns: "id, active, visible",
        filter: [
          "id",
          ["manual-therapies", "facial-therapies", "intravenous-therapy"],
        ],
      },
    ]);
  });

  test("a service with no row is shown and offered; a 'coming soon' service is not in the answer", async () => {
    const { db } = fakeDb([
      { id: "facial-therapies", active: false, visible: false },
      { id: "red-light-therapy", active: false, visible: false },
    ]);
    const states = await readServiceStates(db);
    expect(states).toEqual({
      ...ALL_SERVICES_ON,
      "facial-therapies": { active: false, visible: false },
    });
    expect(Object.keys(states)).not.toContain("red-light-therapy");
  });

  test("a database without the column is asked again without it, and every service is shown", async () => {
    const { db, reads } = fakeDb(
      [
        { id: "manual-therapies", active: true },
        { id: "facial-therapies", active: false },
        { id: "intravenous-therapy", active: true },
      ],
      { column: false },
    );
    expect(await readServiceStates(db)).toEqual({
      "manual-therapies": { active: true, visible: true },
      // «Se puede reservar» still counts: it is the column that was there.
      "facial-therapies": { active: false, visible: true },
      "intravenous-therapy": { active: true, visible: true },
    });
    expect(reads.map((read) => read.columns)).toEqual([
      "id, active, visible",
      "id, active",
    ]);
  });

  test("a database that fails or throws is an error, not 'all on'", async () => {
    for (const failure of ["error", "throw"] as const) {
      const { db } = fakeDb(THREE, { failure });
      await expect(readServiceStates(db)).rejects.toThrow();
    }
  });

  test("so is one whose second try fails: only the missing column is forgiven", async () => {
    for (const failure of ["error", "throw"] as const) {
      const { db, reads } = fakeDb(THREE, {
        column: false,
        failure,
        failOnlyRetry: true,
      });
      await expect(readServiceStates(db)).rejects.toThrow();
      expect(reads).toHaveLength(2);
    }
  });

  test("any other error is not tried again", async () => {
    const { db, reads } = fakeDb(THREE, { failure: "error" });
    await expect(readServiceStates(db)).rejects.toThrow();
    expect(reads).toHaveLength(1);
  });

  test("and the error does not carry the database's own text", async () => {
    const { db } = fakeDb(THREE, { failure: "error" });
    const error = await readServiceStates(db).catch((e: unknown) => e);
    expect(String(error)).not.toContain("boom");
  });
});

describe("readServiceState (one service, for the caller that decides)", () => {
  test("the row's two switches", async () => {
    const { db, reads } = fakeDb(THREE);
    expect(await readServiceState(db, "facial-therapies")).toEqual({
      active: false,
      visible: true,
    });
    expect(await readServiceState(db, "intravenous-therapy")).toEqual({
      active: true,
      visible: false,
    });
    expect(reads[0]).toEqual({
      table: "service_settings",
      columns: "id, active, visible",
      filter: ["id", "facial-therapies"],
    });
  });

  test("no row is null: the caller that decides does not take it for a service that is on", async () => {
    const { db } = fakeDb([]);
    expect(await readServiceState(db, "manual-therapies")).toBeNull();
  });

  test("a service the site does not book is null, and nothing is read", async () => {
    const { db, reads } = fakeDb(THREE);
    for (const other of ["red-light-therapy", "", "made-up", 7, null]) {
      expect(await readServiceState(db, other)).toBeNull();
    }
    expect(reads).toEqual([]);
  });

  test("without the column it is asked again without it, and the service is visible", async () => {
    const { db, reads } = fakeDb([{ id: "manual-therapies", active: true }], {
      column: false,
    });
    expect(await readServiceState(db, "manual-therapies")).toEqual({
      active: true,
      visible: true,
    });
    expect(reads.map((read) => read.columns)).toEqual([
      "id, active, visible",
      "id, active",
    ]);
  });

  test("a database that fails or throws is 'failed', never an exception and never a state", async () => {
    for (const failure of ["error", "throw"] as const) {
      const { db } = fakeDb(THREE, { failure });
      expect(await readServiceState(db, "manual-therapies")).toBe("failed");
    }
    const { db } = fakeDb(THREE, {
      column: false,
      failure: "error",
      failOnlyRetry: true,
    });
    expect(await readServiceState(db, "manual-therapies")).toBe("failed");
  });
});
