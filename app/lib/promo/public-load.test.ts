import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import {
  fakeCouponDb,
  type CouponTables,
  type Row,
} from "@/lib/coupons/fake-coupon-db";
import { PROMO_SETTING_KEY } from "./constants";
import type { PromoCouponFacts } from "./public";
import { loadPromoSnapshot } from "./public-load";
import { readPromoModalStrict } from "./read";
import { defaultPromoModal } from "./schema";

/**
 * What the route keeps, read from fakes (the coupon tables are in the live
 * database since 2026-11-28, but a test never touches it, so
 * `fake-coupon-db.ts` is what answers). What matters: the windows kept are
 * those that may still show; the coupon tables are touched only for those;
 * every failure THROWS (so nothing keeps it); the uses are counted as the
 * judge counts them; and nothing in this call tree can write.
 */

const COUPON_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const W1 = "11111111-1111-4111-8111-111111111111";
const W2 = "22222222-2222-4222-8222-222222222222";
const W3 = "33333333-3333-4333-8333-333333333333";
/** The clock the snapshot is read at. */
const NOW = new Date("2026-12-10T12:00:00.000Z");

let errors: ReturnType<typeof spyOn>;
beforeEach(() => {
  errors = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => errors.mockRestore());

const text = (over: Record<string, string> = {}) => ({
  eyebrow: "Bienvenida",
  title: "10 % en tu primera sesión",
  body: "Reserva online.",
  button: "Reservar",
  url: "",
  ...over,
});

const content = () => ({
  es: text(),
  en: text({ title: "10% off", button: "Book" }),
});

/** A row of `promo_windows` as PostgREST answers it. */
const windowRow = (id: string, over: Row = {}): Row => ({
  id,
  name: "Bienvenida · diciembre",
  enabled: true,
  coupon_code: "BIENVENIDA10",
  delay_seconds: 5,
  starts_at: null,
  ends_at: null,
  content: content(),
  created_by: null,
  created_at: "2026-11-29T10:00:00.000Z",
  updated_by: null,
  updated_at: "2026-11-29T10:00:00.000Z",
  ...over,
});

/** The window that row reads as (`windowFromRow`). */
const windowOf = (over: Record<string, unknown> = {}) => ({
  ...defaultPromoModal(),
  name: "Bienvenida · diciembre",
  enabled: true,
  couponCode: "BIENVENIDA10",
  delaySeconds: 5,
  startsAt: null,
  endsAt: null,
  content: content(),
  ...over,
});

const coupon = (over: Row = {}): Row => ({
  id: COUPON_ID,
  code: "BIENVENIDA10",
  // None of the following may ever be kept.
  name: "Internal: VIP women of the spring list",
  discount_type: "percent",
  discount_value: 10,
  service_ids: ["manual-therapies"],
  tier_ids: [],
  starts_at: null,
  ends_at: null,
  max_redemptions: null,
  max_per_client: 1,
  eligibility: { kind: "segment", segmentId: "s-1" },
  active: true,
  created_at: "2026-11-01T00:00:00Z",
  updated_at: "2026-11-01T00:00:00Z",
  created_by: null,
  ...over,
});

const FACTS: PromoCouponFacts = {
  code: "BIENVENIDA10",
  active: true,
  starts_at: null,
  ends_at: null,
  discount_type: "percent",
  discount_value: 10,
  max_redemptions: null,
  liveUses: 0,
};

const use = (n: number, over: Row = {}): Row => ({
  id: `use-${String(n).padStart(5, "0")}`,
  coupon_id: COUPON_ID,
  booking_id: `b-${n}`,
  email: `p${n}@x.com`,
  contact_id: null,
  code: "BIENVENIDA10",
  list_cents: 7000,
  discount_cents: 700,
  final_cents: 6300,
  created_at: "2026-12-02T00:00:00Z",
  ...over,
});

/** The coupon fake's tables, plus the windows' (which it answers without a column list). */
type Tables = CouponTables & { promo_windows?: Row[] };

const tables = (extra: Tables = {}): Tables => ({
  promo_windows: [windowRow(W1)],
  coupons: [coupon()],
  coupon_redemptions: [],
  bookings: [],
  ...extra,
});

const load = (db: ReturnType<typeof fakeCouponDb>["db"]) =>
  loadPromoSnapshot({ db, now: () => NOW });

/** The coupon read for the one window a case keeps. */
const onlyCoupon = async (db: ReturnType<typeof fakeCouponDb>["db"]) => {
  const { windows } = await load(db);
  expect(windows).toHaveLength(1);
  return windows[0]!.coupon;
};

const asked = (log: { table: string }[], table: string) =>
  log.filter((query) => query.table === table).length;

const couponTablesThrow = {
  throws: (table: string) => table.startsWith("coupon"),
};

describe("what is read", () => {
  test("a window that names a coupon: its id, the window and the coupon's facts, nothing of its internals", async () => {
    const { db, log } = fakeCouponDb(tables());
    const snapshot = await load(db);
    expect(snapshot).toEqual({
      windows: [
        {
          id: W1,
          setting: windowOf(),
          coupon: { kind: "found", facts: FACTS },
        },
      ],
    });
    // The id (needed to count) and the internals are not in what is kept.
    const kept = JSON.stringify(snapshot);
    for (const secret of [
      COUPON_ID,
      "Internal: VIP",
      "segmentId",
      "manual-therapies",
      "max_per_client",
    ]) {
      expect(kept).not.toContain(secret);
    }
    // A coupon with no limit has no uses to count: that table is not read.
    expect(asked(log, "coupon_redemptions")).toBe(0);
    expect(asked(log, "coupons")).toBe(1);
    // The windows are read through the strict reader: the ones that are on.
    const windowsQuery = log.find((q) => q.table === "promo_windows")!;
    expect(windowsQuery.chain.find((s) => s.name === "eq")!.args).toEqual([
      "enabled",
      true,
    ]);
    // And the old key of `app_settings` is not read at all.
    expect(asked(log, "app_settings")).toBe(0);
  });

  test("a window that names no coupon reads no coupon table at all", async () => {
    const { db, log } = fakeCouponDb(
      tables({ promo_windows: [windowRow(W1, { coupon_code: null })] }),
      couponTablesThrow,
    );
    expect(await onlyCoupon(db)).toEqual({ kind: "unread" });
    expect(log.filter((q) => q.table.startsWith("coupon"))).toEqual([]);
  });

  test.each([
    ["switched off", { enabled: false }],
    [
      "written in no language",
      { content: { es: text({ title: "" }), en: text({ button: "" }) } },
    ],
    [
      "over before the snapshot is read",
      {
        starts_at: "2026-12-01T00:00:00.000Z",
        ends_at: "2026-12-10T11:59:59.999Z",
      },
    ],
    ["not a window (a hand-edited row)", { content: "garbage" }],
  ])(
    "a window that is %s is not kept, and never touches the coupon tables",
    async (_why, over) => {
      const { db, log } = fakeCouponDb(
        tables({ promo_windows: [windowRow(W1, over)] }),
        couponTablesThrow,
      );
      expect(await load(db)).toEqual({ windows: [] });
      expect(log.filter((q) => q.table.startsWith("coupon"))).toEqual([]);
    },
  );

  test("a window that ends AT the instant it is read is still kept (both ends inclusive)", async () => {
    const { db } = fakeCouponDb(
      tables({
        promo_windows: [
          windowRow(W1, {
            starts_at: "2026-12-01T00:00:00.000Z",
            ends_at: NOW.toISOString(),
          }),
        ],
      }),
    );
    expect((await onlyCoupon(db)).kind).toBe("found");
  });

  test("a window that has not started yet is kept and has its coupon read (it must be ready at its start)", async () => {
    const { db, log } = fakeCouponDb(
      tables({
        promo_windows: [
          windowRow(W1, { starts_at: "2026-12-20T00:00:00.000Z" }),
        ],
      }),
    );
    expect((await onlyCoupon(db)).kind).toBe("found");
    expect(asked(log, "coupons")).toBe(1);
  });

  test("a window written in ONE language still reads the coupon (the other language is the visitor's to miss)", async () => {
    const { db } = fakeCouponDb(
      tables({
        promo_windows: [
          windowRow(W1, { content: { es: text(), en: text({ title: "" }) } }),
        ],
      }),
    );
    expect((await onlyCoupon(db)).kind).toBe("found");
  });

  test("a coupon that does not exist is `missing`, an answer that may be kept", async () => {
    const { db } = fakeCouponDb(tables({ coupons: [] }));
    expect(await onlyCoupon(db)).toEqual({ kind: "missing" });
  });

  test("no window at all is no window, and no failure", async () => {
    const { db, log } = fakeCouponDb(
      tables({ promo_windows: [] }),
      couponTablesThrow,
    );
    expect(await load(db)).toEqual({ windows: [] });
    expect(log.filter((q) => q.table.startsWith("coupon"))).toEqual([]);
  });

  test("the clock is the one handed over: the same rows read later keep less", async () => {
    const { db } = fakeCouponDb(
      tables({
        promo_windows: [
          windowRow(W1, {
            starts_at: "2026-12-01T00:00:00.000Z",
            ends_at: "2026-12-31T23:59:59.999Z",
          }),
        ],
      }),
    );
    expect(
      (await loadPromoSnapshot({ db, now: () => NOW })).windows,
    ).toHaveLength(1);
    expect(
      (
        await loadPromoSnapshot({
          db,
          now: () => new Date("2027-01-01T00:00:00.000Z"),
        })
      ).windows,
    ).toEqual([]);
  });
});

describe("several windows", () => {
  const OTHER_COUPON_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const november = windowRow(W3, {
    name: "Noviembre",
    starts_at: "2026-11-01T00:00:00.000Z",
    ends_at: "2026-11-30T23:59:59.999Z",
    coupon_code: "NOVIEMBRE",
  });
  const december = windowRow(W1, {
    name: "Diciembre",
    starts_at: "2026-12-01T00:00:00.000Z",
    ends_at: "2026-12-31T23:59:59.999Z",
  });
  const january = windowRow(W2, {
    name: "Enero",
    starts_at: "2027-01-01T00:00:00.000Z",
    ends_at: null,
    coupon_code: "ENERO15",
  });

  test("the ones that may still show are kept, by start, each with its own coupon; the ended one is not even loaded", async () => {
    const { db, log } = fakeCouponDb(
      tables({
        promo_windows: [january, november, december],
        coupons: [
          coupon(),
          coupon({
            id: OTHER_COUPON_ID,
            code: "ENERO15",
            discount_value: 15,
          }),
          coupon({
            id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
            code: "NOVIEMBRE",
          }),
        ],
      }),
    );
    const { windows } = await load(db);
    expect(windows.map((w) => [w.id, w.setting.name])).toEqual([
      [W1, "Diciembre"],
      [W2, "Enero"],
    ]);
    expect(windows[0]!.coupon).toEqual({ kind: "found", facts: FACTS });
    expect(windows[1]!.coupon).toEqual({
      kind: "found",
      facts: { ...FACTS, code: "ENERO15", discount_value: 15 },
    });
    // November's coupon was never asked for.
    const codes = log
      .filter((q) => q.table === "coupons")
      .map((q) => q.chain.find((s) => s.name === "eq")!.args[1]);
    expect(codes.sort()).toEqual(["BIENVENIDA10", "ENERO15"]);
  });

  test("two windows that name the same code read it once", async () => {
    const uses = [use(1)];
    const withWindows = (rows: Row[]) =>
      fakeCouponDb(
        tables({
          promo_windows: rows,
          coupons: [coupon({ max_redemptions: 10 })],
          coupon_redemptions: uses,
          bookings: [{ id: "b-1", status: "confirmed" }],
        }),
      );
    const two = withWindows([
      december,
      { ...january, coupon_code: "BIENVENIDA10" },
    ]);
    const { windows } = await load(two.db);
    expect(windows).toHaveLength(2);
    expect(windows[0]!.coupon).toEqual(windows[1]!.coupon);
    expect(windows[0]!.coupon).toMatchObject({ facts: { liveUses: 1 } });
    expect(asked(two.log, "coupons")).toBe(1);
    // The uses are read a page at a time to an empty one: as many reads as
    // for one window naming it, not twice as many.
    const one = withWindows([december]);
    await load(one.db);
    expect(asked(two.log, "coupon_redemptions")).toBe(
      asked(one.log, "coupon_redemptions"),
    );
  });

  test("a window whose coupon is gone is kept as `missing`, and the others keep theirs", async () => {
    const { db } = fakeCouponDb(
      tables({ promo_windows: [december, january], coupons: [coupon()] }),
    );
    const { windows } = await load(db);
    expect(windows.map((w) => w.coupon.kind)).toEqual(["found", "missing"]);
  });

  test("a row the schema refuses costs only itself", async () => {
    const { db } = fakeCouponDb(
      tables({
        promo_windows: [
          december,
          { ...january, content: { es: text({ title: "<b>" }), en: text() } },
        ],
      }),
    );
    expect((await load(db)).windows.map((w) => w.id)).toEqual([W1]);
  });
});

describe("the uses", () => {
  const limited = (max: number, uses: Row[], bookings: Row[] = []) =>
    tables({
      coupons: [coupon({ max_redemptions: max })],
      coupon_redemptions: uses,
      bookings,
    });

  test("count while the booking is not cancelled, and a booking nobody can see counts", async () => {
    const { db } = fakeCouponDb(
      limited(
        10,
        [use(1), use(2), use(3), use(4), use(5, { bookings: null })],
        [
          { id: "b-1", status: "confirmed" },
          { id: "b-2", status: "pending" },
          { id: "b-3", status: "cancelled" },
          { id: "b-4", status: "draft" },
          // b-5 has no booking row: it is the "cannot be seen" case.
        ],
      ),
    );
    expect(await onlyCoupon(db)).toMatchObject({
      kind: "found",
      facts: { max_redemptions: 10, liveUses: 4 },
    });
  });

  test("a use whose booking is an array, or empty, is read the way the dashboard reads it", async () => {
    const { db } = fakeCouponDb(
      limited(10, [
        use(1, { bookings: [{ status: "cancelled" }] }),
        use(2, { bookings: [{ status: "confirmed" }] }),
        use(3, { bookings: [] }),
      ]),
    );
    expect(await onlyCoupon(db)).toMatchObject({
      facts: { liveUses: 2 },
    });
  });

  test("are counted past the thousand rows one read answers", async () => {
    const uses = Array.from({ length: 1500 }, (_, i) => use(i + 1));
    const { db } = fakeCouponDb(
      limited(
        2000,
        uses,
        uses.map((u) => ({ id: u.booking_id, status: "confirmed" })),
      ),
    );
    expect(await onlyCoupon(db)).toMatchObject({
      facts: { liveUses: 1500 },
    });
  });

  test("only this coupon's uses are counted", async () => {
    const { db } = fakeCouponDb(
      limited(
        10,
        [use(1), use(2, { coupon_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" })],
        [
          { id: "b-1", status: "confirmed" },
          { id: "b-2", status: "confirmed" },
        ],
      ),
    );
    expect(await onlyCoupon(db)).toMatchObject({
      facts: { liveUses: 1 },
    });
  });
});

describe("every failure throws, so nothing keeps it", () => {
  test("the windows cannot be read (an error, or a throw)", async () => {
    for (const options of [
      { fail: (table: string) => table === "promo_windows" },
      { throws: (table: string) => table === "promo_windows" },
    ]) {
      const { db } = fakeCouponDb(tables(), options);
      await expect(load(db)).rejects.toThrow();
    }
  });

  test("the coupons table cannot be read: it does not exist yet, or the database blinked", async () => {
    for (const options of [
      { fail: (table: string) => table === "coupons" },
      { throws: (table: string) => table === "coupons" },
    ]) {
      const { db } = fakeCouponDb(tables(), options);
      await expect(load(db)).rejects.toThrow();
    }
  });

  test("the coupon of ANY kept window cannot be read: the whole snapshot fails, not just that window", async () => {
    const { db } = fakeCouponDb(
      tables({
        promo_windows: [
          windowRow(W1, { coupon_code: null }),
          windowRow(W2, { starts_at: "2027-01-01T00:00:00.000Z" }),
        ],
      }),
      { fail: (table) => table === "coupons" },
    );
    await expect(load(db)).rejects.toThrow();
  });

  test("the uses cannot be read, and a coupon with no limit does not need them", async () => {
    const limitedTables = tables({
      coupons: [coupon({ max_redemptions: 5 })],
    });
    for (const options of [
      { fail: (table: string) => table === "coupon_redemptions" },
      { throws: (table: string) => table === "coupon_redemptions" },
    ]) {
      const { db } = fakeCouponDb(limitedTables, options);
      await expect(load(db)).rejects.toThrow();
    }
    const { db } = fakeCouponDb(tables(), {
      fail: (table) => table === "coupon_redemptions",
    });
    await expect(load(db)).resolves.toBeDefined();
  });
});

// ── The old key of `app_settings` ───────────────────────────────────────
//
// The public route no longer reads it (above: `app_settings` is never asked),
// but its strict reader stays until the cleanup removes it, and so do its
// tests.

// The old key's value reads under the name its copy in the table has.
const windowValue = (over: Record<string, unknown> = {}) => ({
  ...defaultPromoModal(),
  name: "Bienvenida · apertura",
  enabled: true,
  couponCode: "BIENVENIDA10",
  delaySeconds: 5,
  content: content(),
  ...over,
});

const settingRow = (
  value: unknown,
  updatedAt = "2026-12-01T10:00:00Z",
): Row => ({
  key: PROMO_SETTING_KEY,
  value,
  updated_at: updatedAt,
  updated_by: null,
});

const settingTables = (rows: Row[] = [settingRow(windowValue())]) =>
  tables({ app_settings: rows });

describe("the strict reader of the setting", () => {
  test("a row is its window; no row is the default; an unreadable value is the default", async () => {
    expect(
      await readPromoModalStrict(fakeCouponDb(settingTables()).db),
    ).toEqual({
      ok: true,
      setting: windowValue(),
    });
    expect(
      await readPromoModalStrict(fakeCouponDb(settingTables([])).db),
    ).toEqual({ ok: true, setting: defaultPromoModal() });
    expect(
      await readPromoModalStrict(
        fakeCouponDb(settingTables([settingRow("garbage")])).db,
      ),
    ).toEqual({ ok: true, setting: defaultPromoModal() });
  });

  test("a database ERROR and a throw are `ok: false`, which is not the same as off", async () => {
    expect(
      await readPromoModalStrict(
        fakeCouponDb(settingTables(), { fail: (t) => t === "app_settings" }).db,
      ),
    ).toEqual({ ok: false });
    expect(
      await readPromoModalStrict(
        fakeCouponDb(settingTables(), { throws: (t) => t === "app_settings" })
          .db,
      ),
    ).toEqual({ ok: false });
  });

  test("the row's updated_at plays no part: another save time is the same window", async () => {
    const a = await readPromoModalStrict(
      fakeCouponDb(
        settingTables([settingRow(windowValue(), "2026-12-01T10:00:00Z")]),
      ).db,
    );
    const b = await readPromoModalStrict(
      fakeCouponDb(
        settingTables([settingRow(windowValue(), "2026-12-09T08:30:00Z")]),
      ).db,
    );
    expect(a).toEqual(b);
  });
});

/**
 * READ ONLY, from the source: the modules the public route runs through are
 * scanned (comments stripped) for any call that could write. `preview.test.ts`
 * holds its own tree to the same line with a facade that refuses at run time;
 * here the tree is made of plain reads, so the guard is the text.
 */
describe("nothing in the call tree writes", () => {
  const ROOT = join(import.meta.dir, "..", "..", "..");
  const ALIASES: [string, string][] = [
    ["@/", "app/"],
    ["@lib/", "app/lib/"],
    ["@components/", "app/components/"],
  ];
  const strip = (source: string) =>
    source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const read = (path: string) => strip(readFileSync(join(ROOT, path), "utf8"));
  function resolve(from: string, spec: string): string | null {
    let base: string | null = null;
    if (spec.startsWith(".")) base = normalize(join(dirname(from), spec));
    else {
      const alias = ALIASES.find(([prefix]) => spec.startsWith(prefix));
      if (alias) base = alias[1] + spec.slice(alias[0].length);
    }
    if (base === null) return null;
    for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
      try {
        readFileSync(join(ROOT, candidate));
        return candidate;
      } catch {
        // Not that one.
      }
    }
    return null;
  }
  const IMPORT =
    /(?:import|export)\s+(?!type\b)[^'";]*?from\s*["']([^"']+)["']/g;
  function reach(start: string): string[] {
    const seen = new Set<string>();
    const queue = [start];
    while (queue.length > 0) {
      const path = queue.pop()!;
      if (seen.has(path)) continue;
      seen.add(path);
      for (const m of read(path).matchAll(IMPORT)) {
        const next = resolve(path, m[1]!);
        if (next) queue.push(next);
      }
    }
    return [...seen].sort();
  }
  const WRITE =
    /\.(?:insert|update|upsert|delete|rpc)\s*(?:<[^>]*>)?\(|\bupdateTag\s*\(|\brevalidateTag\s*\(/;

  const tree = reach("app/api/promo-modal/route.ts");
  /** The window's own code and the coupon rules and reads it runs through. */
  const ours = tree.filter(
    (path) =>
      path === "app/api/promo-modal/route.ts" ||
      path.startsWith("app/lib/promo/") ||
      path.startsWith("app/lib/coupons/") ||
      path === "app/lib/campaigns/paged-read.ts",
  );

  test("the tree is the one the route runs through", () => {
    for (const path of [
      "app/api/promo-modal/route.ts",
      "app/lib/promo/public.ts",
      "app/lib/promo/public-load.ts",
      "app/lib/promo/read.ts",
      "app/lib/promo/response.ts",
      "app/lib/promo/version.ts",
      "app/lib/promo/window.ts",
      "app/lib/promo/windows.ts",
      "app/lib/coupons/rules.ts",
      "app/lib/coupons/live-use.ts",
      "app/lib/campaigns/paged-read.ts",
    ]) {
      expect(tree).toContain(path);
    }
    // And the writers of the window and of the coupons are NOT in it.
    expect(tree).not.toContain("app/lib/promo/save.ts");
    expect(tree).not.toContain("app/lib/coupons/save.ts");
    expect(tree).not.toContain("app/lib/promo/refresh.ts");
  });

  test.each(ours)(
    "%s has no insert, update, upsert, delete, rpc or cache drop",
    (path) => {
      expect(WRITE.test(read(path))).toBe(false);
    },
  );

  test("the scan catches what it is looking for", () => {
    for (const bad of [
      'db.from("coupons").insert({})',
      'db.from("coupons").update({})',
      'db.from("x").upsert([])',
      'db.from("x").delete()',
      'db.rpc("reserve_coupon", {})',
      'db.rpc<T>("f")',
      'updateTag("promo-modal")',
    ]) {
      expect(WRITE.test(bad)).toBe(true);
    }
    expect(WRITE.test('db.from("coupons").select("id").eq("code", c)')).toBe(
      false,
    );
  });
});
