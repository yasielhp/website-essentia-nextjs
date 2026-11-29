import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PROMO_FIRST_WINDOW_NAME } from "./constants";
import { defaultPromoModal, parsePromoModal } from "./schema";
import { rangesOverlap, windowFromRow, type PromoWindowSpan } from "./windows";

/**
 * What the welcome windows' migration DOES, run on a real Postgres in memory
 * (PGlite): the exact string CLAUDE.md's command sends (comment lines and
 * BEGIN/COMMIT stripped), applied twice, on a stand-in for `app_settings` with
 * the live columns (key text, value jsonb, updated_at timestamptz NOT NULL,
 * updated_by uuid NULL) and the schema's default privileges as they are live
 * (the browser's roles get SELECT, INSERT, UPDATE and DELETE on every new
 * table made by `project_admin`, the service key's role).
 *
 * Pinned here: the table and its CHECKs; that two windows that are ON never
 * share a moment (inclusive ends, an open bound unbounded) while windows that
 * are off may; the copy of the old key's window into the first row; row level
 * security and what the browser's roles may do; and that `rangesOverlap`, the
 * save's own check, answers what the constraint answers.
 *
 * What it cannot show: two saves racing past the save's check (PGlite is one
 * session; the constraint is what decides them, and it is the constraint that
 * is tested), and the live CLI's own handling of the string.
 */
const FILE = join(
  import.meta.dir,
  "..",
  "..",
  "..",
  "insforge",
  "migrations",
  "20261129_promo_windows.sql",
);
const source = readFileSync(FILE, "utf8");

/** What CLAUDE.md's command sends: no comment line, no BEGIN; and no COMMIT;. */
const sent = source
  .split("\n")
  .filter((line) => !line.startsWith("--") && !/^(BEGIN|COMMIT);$/.test(line))
  .join("\n");

const ADMIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SAVED_AT = "2026-11-29T10:15:30.123Z";

let db: PGlite;

async function q<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows;
}

/** The SQLSTATE a statement fails with, "none" if it does not. */
async function sqlstate(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return "none";
  } catch (error) {
    return (error as { code?: string }).code ?? "no code";
  }
}

/** Runs as one of the browser's roles, and always comes back. */
async function as<T>(
  role: "anon" | "authenticated",
  run: () => Promise<T>,
): Promise<T> {
  await db.exec(`RESET ROLE; SET ROLE ${role}`);
  try {
    return await run();
  } finally {
    await db.exec("RESET ROLE; SET ROLE project_admin");
  }
}

/** The window of the old key, as the live value is shaped (no name). */
const liveValue = () => ({
  enabled: true,
  couponCode: "BIENVENIDA10",
  delaySeconds: 5,
  startsAt: null,
  endsAt: "2026-12-31T23:59:59.999Z",
  content: {
    es: {
      eyebrow: "Bienvenida",
      title: "10 % en tu primera sesión",
      body: "Reserva online.",
      button: "Reservar",
      url: "",
    },
    en: {
      eyebrow: "Welcome",
      title: "10 % off your first session",
      body: "Book online.",
      button: "Book",
      url: "",
    },
  },
});

/**
 * Starts over: no table of windows, the old key holding `value` (no row when
 * it is `undefined`), and the file applied once.
 */
async function applyOver(value: unknown): Promise<void> {
  await db.exec("DROP TABLE IF EXISTS promo_windows; DELETE FROM app_settings");
  if (value !== undefined) {
    await q(
      `INSERT INTO app_settings (key, value, updated_at, updated_by)
       VALUES ('promo_modal', $1::jsonb, $2, $3)`,
      [JSON.stringify(value), SAVED_AT, ADMIN],
    );
  }
  await db.exec(sent);
}

let serial = 0;

/** One window, with only what the test says about it. */
async function insertWindow(
  o: {
    name?: string;
    enabled?: boolean;
    startsAt?: string | null;
    endsAt?: string | null;
    couponCode?: string | null;
    delaySeconds?: number;
    content?: unknown;
  } = {},
): Promise<string> {
  serial += 1;
  const rows = await q<{ id: string }>(
    `INSERT INTO promo_windows
       (name, enabled, coupon_code, delay_seconds, starts_at, ends_at, content)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb) RETURNING id`,
    [
      o.name ?? `Ventana ${serial}`,
      o.enabled ?? true,
      o.couponCode ?? null,
      o.delaySeconds ?? 5,
      o.startsAt ?? null,
      o.endsAt ?? null,
      JSON.stringify("content" in o ? o.content : defaultPromoModal().content),
    ],
  );
  return rows[0]!.id;
}

/** A window that is ON over this span. */
const on = (span: PromoWindowSpan) =>
  insertWindow({ enabled: true, startsAt: span.startsAt, endsAt: span.endsAt });

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE project_admin NOLOGIN BYPASSRLS;
    GRANT ALL ON SCHEMA public TO project_admin;
    GRANT USAGE ON SCHEMA public TO anon, authenticated;
    ALTER DEFAULT PRIVILEGES FOR ROLE project_admin IN SCHEMA public
      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO anon, authenticated;
    SET ROLE project_admin;
    CREATE TABLE app_settings (
      key text PRIMARY KEY,
      value jsonb NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now(),
      updated_by uuid
    );
  `);
  // The string the CLI is sent, and a second time: it can be run again.
  await db.exec(sent);
  await db.exec(sent);
}, 60_000);

afterAll(async () => {
  await db.close();
});

beforeEach(async () => {
  await db.exec("TRUNCATE promo_windows");
});

describe("the file", () => {
  // The first line says when the file was applied to the live database (the
  // sibling migrations' tests pin theirs the same way).
  test("says when it was applied", () => {
    expect(source.split("\n")[0]).toStartWith(
      "-- APPLIED to the live database on 20",
    );
    expect(source.split("\n")[0]).toBe(
      '-- APPLIED to the live database on 2026-11-29, and verified (see "Verify afterwards" below). (Was: NOT APPLIED.)',
    );
  });

  test("every comment is a whole line, so the command's filter takes them all and the string opens with SQL", () => {
    expect(sent.trimStart()).toStartWith("CREATE TABLE IF NOT EXISTS");
    expect(sent).not.toContain("--");
    expect(sent).not.toMatch(/^(BEGIN|COMMIT);$/m);
  });

  test("copies under the name the code gives the copied window (`PROMO_FIRST_WINDOW_NAME`)", () => {
    expect(PROMO_FIRST_WINDOW_NAME).toBe("Bienvenida · apertura");
    expect(sent).toContain(`'${PROMO_FIRST_WINDOW_NAME}'`);
  });
});

describe("the table", () => {
  test("has the columns of the contract, with their types", async () => {
    const columns = await q<{ c: string; ty: string; n: string }>(
      `SELECT column_name AS c, data_type AS ty, is_nullable AS n
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'promo_windows'
       ORDER BY ordinal_position`,
    );
    expect(columns.map((c) => `${c.c} ${c.ty} ${c.n}`)).toEqual([
      "id uuid NO",
      "name text NO",
      "enabled boolean NO",
      "coupon_code text YES",
      "delay_seconds integer NO",
      "starts_at timestamp with time zone YES",
      "ends_at timestamp with time zone YES",
      "content jsonb NO",
      "created_by uuid YES",
      "created_at timestamp with time zone NO",
      "updated_by uuid YES",
      "updated_at timestamp with time zone NO",
    ]);
  });

  test("the dates CHECK and the exclusion constraint, partial, by name", async () => {
    const constraints = await q<{
      conname: string;
      contype: string;
      def: string;
    }>(
      `SELECT conname, contype, pg_get_constraintdef(oid) AS def
       FROM pg_constraint
       WHERE conrelid = 'public.promo_windows'::regclass
         AND conname IN ('promo_windows_dates', 'promo_windows_no_overlap')
       ORDER BY 1`,
    );
    expect(constraints.map((c) => [c.conname, c.contype])).toEqual([
      ["promo_windows_dates", "c"],
      ["promo_windows_no_overlap", "x"],
    ]);
    const exclusion = constraints[1]!.def;
    expect(exclusion).toContain("USING gist");
    expect(exclusion).toContain("'[]'");
    expect(exclusion).toContain("WITH &&");
    expect(exclusion).toContain("WHERE (enabled)");
  });

  test("a new row is off, with its id and both instants made by the database", async () => {
    const [row] = await q<Record<string, unknown>>(
      `INSERT INTO promo_windows (name, delay_seconds, content)
       VALUES ('Nueva', 5, '{}') RETURNING *`,
    );
    expect(row!.enabled).toBe(false);
    expect(typeof row!.id).toBe("string");
    expect(row!.created_at).toBeInstanceOf(Date);
    expect(row!.updated_at).toBeInstanceOf(Date);
  });
});

describe("two windows that are ON never share a moment", () => {
  test("two with no dates: each covers all time, so the second is refused", async () => {
    await on({ startsAt: null, endsAt: null });
    expect(await sqlstate(() => on({ startsAt: null, endsAt: null }))).toBe(
      "23P01",
    );
  });

  test("a window with no dates is refused beside ANY window that is on", async () => {
    await on({
      startsAt: "2027-03-01T00:00:00.000Z",
      endsAt: "2027-03-31T23:59:59.999Z",
    });
    expect(await sqlstate(() => on({ startsAt: null, endsAt: null }))).toBe(
      "23P01",
    );
  });

  test("ends are inclusive: one ending at an instant and one starting at that very instant clash", async () => {
    await on({
      startsAt: "2026-12-01T00:00:00.000Z",
      endsAt: "2026-12-31T23:59:59.999Z",
    });
    expect(
      await sqlstate(() =>
        on({
          startsAt: "2026-12-31T23:59:59.999Z",
          endsAt: "2027-01-31T23:59:59.999Z",
        }),
      ),
    ).toBe("23P01");
  });

  test("the form's days never touch: December's last moment and January's first are one millisecond apart, and both are on", async () => {
    await on({
      startsAt: "2026-12-01T00:00:00.000Z",
      endsAt: "2026-12-31T23:59:59.999Z",
    });
    expect(
      await sqlstate(() =>
        on({
          startsAt: "2027-01-01T00:00:00.000Z",
          endsAt: "2027-01-31T23:59:59.999Z",
        }),
      ),
    ).toBe("none");
  });

  test("an open start reaches back for ever, and an open end forward", async () => {
    await on({ startsAt: null, endsAt: "2026-12-31T23:59:59.999Z" });
    expect(
      await sqlstate(() =>
        on({
          startsAt: "2020-01-01T00:00:00.000Z",
          endsAt: "2020-01-02T00:00:00.000Z",
        }),
      ),
    ).toBe("23P01");
    expect(
      await sqlstate(() =>
        on({ startsAt: "2027-01-01T00:00:00.000Z", endsAt: null }),
      ),
    ).toBe("none");
    // That one is open forward: nothing later can be on.
    expect(
      await sqlstate(() =>
        on({
          startsAt: "2099-01-01T00:00:00.000Z",
          endsAt: "2099-01-02T00:00:00.000Z",
        }),
      ),
    ).toBe("23P01");
  });

  test("windows that are OFF may overlap freely, with each other and with one that is on", async () => {
    await insertWindow({ enabled: false });
    await insertWindow({ enabled: false });
    expect(await sqlstate(() => insertWindow({ enabled: true }))).toBe("none");
    expect(await sqlstate(() => insertWindow({ enabled: false }))).toBe("none");
    const [count] = await q<{ n: number }>(
      "SELECT count(*)::int AS n FROM promo_windows",
    );
    expect(count!.n).toBe(4);
  });

  test("switching on one that overlaps a window that is on is refused, and it stays off", async () => {
    await on({ startsAt: null, endsAt: null });
    const off = await insertWindow({
      enabled: false,
      startsAt: "2026-12-01T00:00:00.000Z",
      endsAt: "2026-12-31T23:59:59.999Z",
    });
    expect(
      await sqlstate(() =>
        q("UPDATE promo_windows SET enabled = true WHERE id = $1", [off]),
      ),
    ).toBe("23P01");
    const [row] = await q<{ enabled: boolean }>(
      "SELECT enabled FROM promo_windows WHERE id = $1",
      [off],
    );
    expect(row!.enabled).toBe(false);
  });

  test("moving the dates of one that is on onto another's is refused too", async () => {
    await on({
      startsAt: "2026-12-01T00:00:00.000Z",
      endsAt: "2026-12-31T23:59:59.999Z",
    });
    const january = await on({
      startsAt: "2027-01-01T00:00:00.000Z",
      endsAt: "2027-01-31T23:59:59.999Z",
    });
    expect(
      await sqlstate(() =>
        q(
          "UPDATE promo_windows SET starts_at = '2026-12-15T00:00:00Z' WHERE id = $1",
          [january],
        ),
      ),
    ).toBe("23P01");
  });

  test("the refusal names the constraint, which is what the save reads besides the code", async () => {
    await on({ startsAt: null, endsAt: null });
    let message = "";
    try {
      await on({ startsAt: null, endsAt: null });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("promo_windows_no_overlap");
    expect(message).toMatch(
      /conflicting key value violates exclusion constraint/,
    );
  });
});

describe("the save's own check agrees with the constraint", () => {
  const D = (text: string) => text;
  const cases: [string, PromoWindowSpan, PromoWindowSpan][] = [
    [
      "both open",
      { startsAt: null, endsAt: null },
      { startsAt: null, endsAt: null },
    ],
    [
      "open against dated",
      { startsAt: null, endsAt: null },
      {
        startsAt: D("2026-12-01T00:00:00.000Z"),
        endsAt: D("2026-12-31T23:59:59.999Z"),
      },
    ],
    [
      "touching at one instant",
      {
        startsAt: D("2026-12-01T00:00:00.000Z"),
        endsAt: D("2026-12-10T12:00:00.000Z"),
      },
      {
        startsAt: D("2026-12-10T12:00:00.000Z"),
        endsAt: D("2026-12-20T00:00:00.000Z"),
      },
    ],
    [
      "one millisecond apart",
      {
        startsAt: D("2026-12-01T00:00:00.000Z"),
        endsAt: D("2026-12-10T11:59:59.999Z"),
      },
      {
        startsAt: D("2026-12-10T12:00:00.000Z"),
        endsAt: D("2026-12-20T00:00:00.000Z"),
      },
    ],
    [
      "one inside the other",
      {
        startsAt: D("2026-12-01T00:00:00.000Z"),
        endsAt: D("2026-12-31T23:59:59.999Z"),
      },
      {
        startsAt: D("2026-12-10T00:00:00.000Z"),
        endsAt: D("2026-12-11T00:00:00.000Z"),
      },
    ],
    [
      "crossing",
      {
        startsAt: D("2026-12-01T00:00:00.000Z"),
        endsAt: D("2026-12-15T00:00:00.000Z"),
      },
      {
        startsAt: D("2026-12-10T00:00:00.000Z"),
        endsAt: D("2026-12-20T00:00:00.000Z"),
      },
    ],
    [
      "far apart",
      {
        startsAt: D("2026-01-01T00:00:00.000Z"),
        endsAt: D("2026-01-31T23:59:59.999Z"),
      },
      {
        startsAt: D("2026-06-01T00:00:00.000Z"),
        endsAt: D("2026-06-30T23:59:59.999Z"),
      },
    ],
    [
      "open start before a later window",
      { startsAt: null, endsAt: D("2026-11-30T23:59:59.999Z") },
      { startsAt: D("2026-12-01T00:00:00.000Z"), endsAt: null },
    ],
    [
      "open start reaching a later start",
      { startsAt: null, endsAt: D("2026-12-01T00:00:00.000Z") },
      { startsAt: D("2026-12-01T00:00:00.000Z"), endsAt: null },
    ],
    [
      "two open ends",
      { startsAt: D("2026-12-01T00:00:00.000Z"), endsAt: null },
      { startsAt: D("2030-01-01T00:00:00.000Z"), endsAt: null },
    ],
    [
      "two open starts",
      { startsAt: null, endsAt: D("2020-01-01T00:00:00.000Z") },
      { startsAt: null, endsAt: D("2030-01-01T00:00:00.000Z") },
    ],
    [
      "the same instant written in another zone",
      {
        startsAt: D("2026-12-01T00:00:00.000Z"),
        endsAt: D("2026-12-10T12:00:00.000Z"),
      },
      {
        startsAt: D("2026-12-10T13:00:00+01:00"),
        endsAt: D("2026-12-20T00:00:00+01:00"),
      },
    ],
    [
      "an hour apart once the zone is read",
      {
        startsAt: D("2026-12-01T00:00:00.000Z"),
        endsAt: D("2026-12-10T12:00:00.000Z"),
      },
      {
        startsAt: D("2026-12-10T14:00:00+01:00"),
        endsAt: D("2026-12-20T00:00:00+01:00"),
      },
    ],
    [
      "a window of one instant inside another",
      {
        startsAt: D("2026-12-01T00:00:00.000Z"),
        endsAt: D("2026-12-02T00:00:00.000Z"),
      },
      {
        startsAt: D("2026-12-01T12:00:00.000Z"),
        endsAt: D("2026-12-01T12:00:00.001Z"),
      },
    ],
  ];

  test.each(cases)("%s", async (_, a, b) => {
    await on(a);
    const refused = (await sqlstate(() => on(b))) === "23P01";
    expect({ database: refused, code: rangesOverlap(a, b) }).toEqual({
      database: refused,
      code: refused,
    });
    // The rule is symmetric, in the code and in the database.
    expect(rangesOverlap(b, a)).toBe(refused);
    await db.exec("TRUNCATE promo_windows");
    await on(b);
    expect((await sqlstate(() => on(a))) === "23P01").toBe(refused);
  });

  test("the table holds both answers: some cases clash and some do not", () => {
    const answers = new Set(cases.map(([, a, b]) => rangesOverlap(a, b)));
    expect(answers).toEqual(new Set([true, false]));
  });
});

describe("the CHECKs", () => {
  test("an end that is not after the start is refused; either bound alone is fine", async () => {
    const at = "2026-12-01T00:00:00.000Z";
    expect(
      await sqlstate(() =>
        insertWindow({ enabled: false, startsAt: at, endsAt: at }),
      ),
    ).toBe("23514");
    expect(
      await sqlstate(() =>
        insertWindow({
          enabled: false,
          startsAt: at,
          endsAt: "2026-11-30T00:00:00.000Z",
        }),
      ),
    ).toBe("23514");
    expect(
      await sqlstate(() => insertWindow({ enabled: false, startsAt: at })),
    ).toBe("none");
    expect(
      await sqlstate(() => insertWindow({ enabled: false, endsAt: at })),
    ).toBe("none");
  });

  test("a name is 1 to 80 characters once trimmed (emoji counted as one)", async () => {
    for (const bad of ["", "   ", "a".repeat(81)]) {
      expect({
        bad,
        state: await sqlstate(() =>
          insertWindow({ name: bad, enabled: false }),
        ),
      }).toEqual({ bad, state: "23514" });
    }
    for (const good of ["a", "a".repeat(80), "🌴".repeat(80), "  Enero  "]) {
      expect({
        good,
        state: await sqlstate(() =>
          insertWindow({ name: good, enabled: false }),
        ),
      }).toEqual({ good, state: "none" });
    }
  });

  test("a coupon code is a code or nothing; the delay is 0 to 60; the content an object", async () => {
    for (const code of ["bienvenida10", "AB", "NO VALE", "X".repeat(33)]) {
      expect(
        await sqlstate(() =>
          insertWindow({ enabled: false, couponCode: code }),
        ),
      ).toBe("23514");
    }
    expect(
      await sqlstate(() =>
        insertWindow({ enabled: false, couponCode: "BIENVENIDA10" }),
      ),
    ).toBe("none");
    for (const delay of [-1, 61]) {
      expect(
        await sqlstate(() =>
          insertWindow({ enabled: false, delaySeconds: delay }),
        ),
      ).toBe("23514");
    }
    for (const delay of [0, 60]) {
      expect(
        await sqlstate(() =>
          insertWindow({ enabled: false, delaySeconds: delay }),
        ),
      ).toBe("none");
    }
    for (const content of [[], "x", 7, null]) {
      expect(
        await sqlstate(() => insertWindow({ enabled: false, content })),
      ).toBe("23514");
    }
  });
});

describe("the copy of the old key's window", () => {
  // Each test here starts over; the table is put back as the others expect it.
  afterAll(async () => {
    await applyOver(undefined);
  });

  type Copied = Record<string, unknown> & { json: Record<string, unknown> };
  const copied = () =>
    q<Copied>(
      `SELECT w.*, row_to_json(w) AS json FROM promo_windows w ORDER BY created_at`,
    );

  test("is the first row, named, with every field of the value and its author and instant as both creation and change", async () => {
    await applyOver(liveValue());
    const rows = await copied();
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.name).toBe(PROMO_FIRST_WINDOW_NAME);
    expect(row.enabled).toBe(true);
    expect(row.coupon_code).toBe("BIENVENIDA10");
    expect(row.delay_seconds).toBe(5);
    expect(row.starts_at).toBeNull();
    expect((row.ends_at as Date).toISOString()).toBe(
      "2026-12-31T23:59:59.999Z",
    );
    expect(row.content).toEqual(liveValue().content);
    expect(row.created_by).toBe(ADMIN);
    expect(row.updated_by).toBe(ADMIN);
    expect((row.created_at as Date).toISOString()).toBe(SAVED_AT);
    expect((row.updated_at as Date).toISOString()).toBe(SAVED_AT);
  });

  test("reads back, through the code that reads the table, as the old key's value under its new name", async () => {
    await applyOver(liveValue());
    const [row] = await copied();
    // `row_to_json` writes the instants as PostgREST does (ISO 8601 with the zone).
    expect(windowFromRow(row!.json)).toEqual(
      parsePromoModal({ ...liveValue(), name: PROMO_FIRST_WINDOW_NAME }),
    );
    expect(windowFromRow(row!.json)).not.toBeNull();
  });

  test("cuts the copied instant to whole milliseconds, the version the dashboard reads and an edit is held to", async () => {
    await db.exec(
      "DROP TABLE IF EXISTS promo_windows; DELETE FROM app_settings",
    );
    // A row written by hand or by `now()` holds microseconds; the dashboard's
    // version is `toISOString` (milliseconds), and an edit lands only on that
    // exact `updated_at`: uncut, the window could never be edited.
    await q(
      `INSERT INTO app_settings (key, value, updated_at, updated_by)
       VALUES ('promo_modal', $1::jsonb, '2026-11-29T02:50:28.552987Z', $2)`,
      [JSON.stringify(liveValue()), ADMIN],
    );
    await db.exec(sent);
    const [row] = await q<{ exact_updated: boolean; exact_created: boolean }>(
      `SELECT updated_at = '2026-11-29T02:50:28.552Z'::timestamptz AS exact_updated,
              created_at = '2026-11-29T02:50:28.552Z'::timestamptz AS exact_created
       FROM promo_windows`,
    );
    expect(row).toEqual({ exact_updated: true, exact_created: true });
  });

  test("leaves the old key's row as it was", async () => {
    await applyOver(liveValue());
    const settings = await q<{ value: unknown; updated_at: Date }>(
      "SELECT value, updated_at FROM app_settings WHERE key = 'promo_modal'",
    );
    expect(settings).toHaveLength(1);
    expect(settings[0]!.value).toEqual(liveValue());
    expect(settings[0]!.updated_at.toISOString()).toBe(SAVED_AT);
  });

  test("applied again, it adds no second copy", async () => {
    await applyOver(liveValue());
    await db.exec(sent);
    await db.exec(sent);
    expect(await copied()).toHaveLength(1);
  });

  test("into a table that already has windows, it copies nothing", async () => {
    await applyOver(undefined);
    await insertWindow({ name: "Enero" });
    await q(
      `INSERT INTO app_settings (key, value, updated_at, updated_by)
       VALUES ('promo_modal', $1::jsonb, $2, $3)`,
      [JSON.stringify(liveValue()), SAVED_AT, ADMIN],
    );
    await db.exec(sent);
    const rows = await copied();
    expect(rows.map((row) => row.name)).toEqual(["Enero"]);
  });

  test("no row of the old key copies nothing", async () => {
    await applyOver(undefined);
    expect(await copied()).toEqual([]);
  });

  test.each([
    ["a string", "x"],
    ["a number", 7],
    ["a list", []],
    ["JSON null", null],
    ["an object with no content", { ...liveValue(), content: undefined }],
    [
      "an object whose content is not an object",
      { ...liveValue(), content: "x" },
    ],
  ])("a value that is %s copies nothing", async (_, value) => {
    await applyOver(value);
    expect(await copied()).toEqual([]);
  });

  test("the payments row beside it is never copied", async () => {
    await applyOver(undefined);
    await db.exec("DROP TABLE promo_windows");
    await q(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES ('payments', $1::jsonb, now())`,
      [JSON.stringify({ ...liveValue(), fullPaymentDiscountPercent: 0 })],
    );
    await db.exec(sent);
    expect(await copied()).toEqual([]);
    await q("DELETE FROM app_settings WHERE key = 'payments'");
  });

  test("only a JSON `true` copies it switched on: anything else is off", async () => {
    for (const enabled of [false, "true", 1, undefined]) {
      await applyOver({ ...liveValue(), enabled });
      const [row] = await copied();
      expect({ enabled, copied: row!.enabled }).toEqual({
        enabled,
        copied: false,
      });
    }
  });

  test("a value the table refuses fails the WHOLE string: nothing is applied, not even the table", async () => {
    await db.exec(
      "DROP TABLE IF EXISTS promo_windows; DELETE FROM app_settings",
    );
    await q(
      `INSERT INTO app_settings (key, value, updated_at, updated_by)
       VALUES ('promo_modal', $1::jsonb, $2, $3)`,
      [JSON.stringify({ ...liveValue(), delaySeconds: 99 }), SAVED_AT, ADMIN],
    );
    expect(await sqlstate(() => db.exec(sent))).toBe("23514");
    const [table] = await q<{ t: string | null }>(
      "SELECT to_regclass('public.promo_windows')::text AS t",
    );
    expect(table!.t).toBeNull();
  });
});

describe("closed to the browser's roles", () => {
  test("row level security is on, and no policy exists", async () => {
    const [table] = await q<{ relrowsecurity: boolean }>(
      `SELECT relrowsecurity FROM pg_class
       WHERE relnamespace = 'public'::regnamespace AND relname = 'promo_windows'`,
    );
    expect(table!.relrowsecurity).toBe(true);
    expect(
      await q("SELECT * FROM pg_policies WHERE tablename = 'promo_windows'"),
    ).toEqual([]);
  });

  test("the browser roles keep SELECT only, the owner everything", async () => {
    const rows = await q<{
      role: string;
      s: boolean;
      i: boolean;
      u: boolean;
      d: boolean;
    }>(
      `SELECT r.role,
              has_table_privilege(r.role, 'public.promo_windows', 'SELECT') AS s,
              has_table_privilege(r.role, 'public.promo_windows', 'INSERT') AS i,
              has_table_privilege(r.role, 'public.promo_windows', 'UPDATE') AS u,
              has_table_privilege(r.role, 'public.promo_windows', 'DELETE') AS d
       FROM (VALUES ('anon'), ('authenticated'), ('project_admin')) AS r(role)
       ORDER BY 1`,
    );
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      const owner = row.role === "project_admin";
      expect([row.role, row.s, row.i, row.u, row.d]).toEqual([
        row.role,
        true,
        owner,
        owner,
        owner,
      ]);
    }
  });

  test.each(["anon", "authenticated"] as const)(
    "%s reads nothing and writes nothing",
    async (role) => {
      await insertWindow({ name: "Secreta" });
      await as(role, async () => {
        expect(await q("SELECT * FROM promo_windows")).toEqual([]);
        for (const statement of [
          "INSERT INTO promo_windows (name, delay_seconds, content) VALUES ('x', 5, '{}')",
          "UPDATE promo_windows SET enabled = false",
          "DELETE FROM promo_windows",
        ]) {
          expect(await sqlstate(() => q(statement))).toBe("42501");
        }
      });
      const [count] = await q<{ n: number }>(
        "SELECT count(*)::int AS n FROM promo_windows",
      );
      expect(count!.n).toBe(1);
    },
  );
});
