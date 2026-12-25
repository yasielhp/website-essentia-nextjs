import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";

/**
 * The one read of the ledger (the screen's and `list_transactions`'), with the
 * database replaced by rows in memory that honour the page asked for.
 */
const real = { ...(await import("@/lib/insforge-admin")) };

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
let broken: string | null;
let brokenCode = "x";

function from(table: string) {
  const tests: ((row: Row) => boolean)[] = [];
  let page: [number, number] | null = null;
  const q = {
    select: () => q,
    order: () => q,
    in: (k: string, v: unknown[]) => (tests.push((r) => v.includes(r[k])), q),
    gte: (k: string, v: string) => (tests.push((r) => String(r[k]) >= v), q),
    lte: (k: string, v: string) => (tests.push((r) => String(r[k]) <= v), q),
    range: (a: number, b: number) => ((page = [a, b]), q),
    then: (resolve: (value: unknown) => void) => {
      if (broken === table)
        return resolve({ data: null, error: { code: brokenCode } });
      const rows = (tables[table] ?? []).filter((r) =>
        tests.every((t) => t(r)),
      );
      resolve({
        data: page ? rows.slice(page[0], page[1] + 1) : rows,
        error: null,
      });
    },
  };
  return q;
}

let readLedger: typeof import("./read-ledger").readLedger;
beforeAll(async () => {
  mock.module("@/lib/insforge-admin", () => ({
    ...real,
    getAdminClient: () => ({ database: { from } }),
  }));
  ({ readLedger } = await import("./read-ledger"));
});
afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real);
});

const booking = (id: string, over: Row = {}): Row => ({
  id,
  status: "confirmed",
  payment_status: "paid",
  payment_mode: "full",
  price_eur: 10,
  amount_paid_eur: 10,
  created_at: "2026-12-20T10:00:00Z",
  ...over,
});

beforeEach(() => {
  broken = null;
  brokenCode = "x";
  tables = {
    bookings: [],
    contact_bonuses: [],
    gift_cards: [],
    memberships: [],
    race_registrations: [],
    education_registrations: [],
  };
});

describe("readLedger", () => {
  test("reads past the database's 1000 rows a request", async () => {
    tables.bookings = Array.from({ length: 2300 }, (_, i) => booking(`b${i}`));
    const ledger = await readLedger();
    expect(ledger.rows).toHaveLength(2300);
    expect(ledger.truncated).toBe(false);
  });

  test("leaves out abandoned drafts, and dates a card's lines by their own days", async () => {
    tables.bookings = [
      booking("kept"),
      booking("draft", {
        status: "draft",
        payment_status: "pending",
        amount_paid_eur: 0,
      }),
    ];
    tables.gift_cards = [
      {
        id: "g",
        status: "redeemed",
        treatment_name: "Espira",
        price_cents: 7000,
        amount_paid_cents: 7000,
        paid_at: "2026-11-01T10:00:00Z",
        redeemed_at: "2026-12-21T10:00:00Z",
        redeemed_booking_id: null,
      },
    ];
    const ledger = await readLedger({ from: "2026-12-01", to: "2026-12-31" });
    expect(ledger.rows.map((r) => `${r.type}:${r.id}`)).toEqual([
      "giftUse:g",
      "booking:kept",
    ]);
  });

  test("a difference is listed on its own day, and a database without that table has none", async () => {
    tables.gift_cards = [
      {
        id: "g",
        status: "delivered",
        treatment_name: "Espira",
        price_cents: 7000,
        amount_paid_cents: 7000,
        paid_at: "2026-11-01T10:00:00Z",
      },
    ];
    tables.gift_card_changes = [
      {
        id: "ch",
        gift_card_id: "g",
        from_name: "Suero",
        to_name: "Espira",
        extra_cents: 2500,
        paid_method: "cash",
        created_at: "2026-12-21T10:00:00Z",
      },
    ];
    const december = { from: "2026-12-01", to: "2026-12-31" };
    expect((await readLedger(december)).rows.map((r) => r.id)).toEqual(["ch"]);
    broken = "gift_card_changes";
    await expect(readLedger()).rejects.toThrow();
    brokenCode = "PGRST205";
    expect((await readLedger()).rows.map((r) => r.id)).toEqual(["g"]);
  });

  test("a table that cannot be read fails the whole ledger, never half of it", async () => {
    broken = "gift_cards";
    await expect(readLedger()).rejects.toThrow();
  });
});
