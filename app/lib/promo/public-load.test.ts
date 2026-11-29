import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import {
  fakeCouponDb,
  type CouponTables,
  type Row,
} from "@/lib/coupons/fake-coupon-db";
import { PROMO_SETTING_KEY } from "./constants";
import { loadPromoSnapshot } from "./public-load";
import { readPromoModalStrict } from "./read";
import { defaultPromoModal } from "./schema";

/**
 * What the route keeps, read from fakes (the coupon tables are in the live
 * database since 2026-11-28, but a test never touches it, so
 * `fake-coupon-db.ts` is what answers). What matters: the
 * coupon tables are touched only when a window could show; every failure
 * THROWS (so nothing keeps it); the uses are counted as the judge counts them;
 * and nothing in this call tree can write.
 */

const COUPON_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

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

// The old key's value reads under the name its copy in the table has.
const windowValue = (over: Record<string, unknown> = {}) => ({
  ...defaultPromoModal(),
  name: "Bienvenida · apertura",
  enabled: true,
  couponCode: "BIENVENIDA10",
  delaySeconds: 5,
  content: {
    es: text(),
    en: text({ title: "10% off", button: "Book" }),
  },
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

const tables = (extra: CouponTables = {}): CouponTables => ({
  app_settings: [settingRow(windowValue())],
  coupons: [coupon()],
  coupon_redemptions: [],
  bookings: [],
  ...extra,
});

const asked = (log: { table: string }[], table: string) =>
  log.filter((query) => query.table === table).length;

describe("what is read", () => {
  test("a window that names a coupon: the setting and the coupon's facts, nothing of its internals", async () => {
    const { db, log } = fakeCouponDb(tables());
    const snapshot = await loadPromoSnapshot({ db });
    expect(snapshot.setting).toEqual(windowValue());
    expect(snapshot.coupon).toEqual({
      kind: "found",
      facts: {
        code: "BIENVENIDA10",
        active: true,
        starts_at: null,
        ends_at: null,
        discount_type: "percent",
        discount_value: 10,
        max_redemptions: null,
        liveUses: 0,
      },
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
  });

  test("a window that names no coupon reads no coupon table at all", async () => {
    const { db, log } = fakeCouponDb(
      tables({ app_settings: [settingRow(windowValue({ couponCode: null }))] }),
      {
        throws: (table) =>
          table === "coupons" || table === "coupon_redemptions",
      },
    );
    const snapshot = await loadPromoSnapshot({ db });
    expect(snapshot.coupon).toEqual({ kind: "unread" });
    expect(asked(log, "coupons")).toBe(0);
    expect(asked(log, "coupon_redemptions")).toBe(0);
  });

  test.each([
    ["switched off", { enabled: false }],
    [
      "written in no language",
      { content: { es: text({ title: "" }), en: text({ button: "" }) } },
    ],
  ])(
    "a window that is %s never touches the coupon tables, so a missing table cannot hurt it",
    async (_why, over) => {
      const { db, log } = fakeCouponDb(
        tables({ app_settings: [settingRow(windowValue(over))] }),
        { throws: (table) => table.startsWith("coupon") },
      );
      const snapshot = await loadPromoSnapshot({ db });
      expect(snapshot.coupon).toEqual({ kind: "unread" });
      expect(log.filter((q) => q.table.startsWith("coupon"))).toEqual([]);
    },
  );

  test.each([
    [
      "not started yet (it must be ready at its start)",
      { startsAt: "2026-12-20T00:00:00.000Z" },
    ],
    [
      "over (the clock's question, asked per request, not the snapshot's)",
      {
        endsAt: "2026-12-09T23:59:59.999Z",
        startsAt: "2026-12-01T00:00:00.000Z",
      },
    ],
  ])(
    "a window that is %s still has its coupon read, whatever its dates",
    async (_why, over) => {
      const { db, log } = fakeCouponDb(
        tables({ app_settings: [settingRow(windowValue(over))] }),
      );
      const snapshot = await loadPromoSnapshot({ db });
      expect(snapshot.coupon.kind).toBe("found");
      expect(asked(log, "coupons")).toBe(1);
    },
  );

  test("a window written in ONE language still reads the coupon (the other language is the visitor's to miss)", async () => {
    const { db } = fakeCouponDb(
      tables({
        app_settings: [
          settingRow(
            windowValue({ content: { es: text(), en: text({ title: "" }) } }),
          ),
        ],
      }),
    );
    expect((await loadPromoSnapshot({ db })).coupon.kind).toBe("found");
  });

  test("a coupon that does not exist is `missing`, an answer that may be kept", async () => {
    const { db } = fakeCouponDb(tables({ coupons: [] }));
    expect((await loadPromoSnapshot({ db })).coupon).toEqual({
      kind: "missing",
    });
  });

  test("no row at all is the default window, off, and no failure", async () => {
    const { db } = fakeCouponDb(tables({ app_settings: [] }));
    const snapshot = await loadPromoSnapshot({ db });
    expect(snapshot.setting).toEqual(defaultPromoModal());
    expect(snapshot.coupon).toEqual({ kind: "unread" });
  });

  test("a row that is not a window is the default window, off (a stable state, not a failure)", async () => {
    const { db } = fakeCouponDb(
      tables({ app_settings: [settingRow({ enabled: "yes", extra: 1 })] }),
    );
    const snapshot = await loadPromoSnapshot({ db });
    expect(snapshot.setting).toEqual(defaultPromoModal());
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
    const snapshot = await loadPromoSnapshot({ db });
    expect(snapshot.coupon).toMatchObject({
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
    expect((await loadPromoSnapshot({ db })).coupon).toMatchObject({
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
    expect((await loadPromoSnapshot({ db })).coupon).toMatchObject({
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
    expect((await loadPromoSnapshot({ db })).coupon).toMatchObject({
      facts: { liveUses: 1 },
    });
  });
});

describe("every failure throws, so nothing keeps it", () => {
  test("the setting cannot be read (an error, or a throw)", async () => {
    for (const options of [
      { fail: (table: string) => table === "app_settings" },
      { throws: (table: string) => table === "app_settings" },
    ]) {
      const { db } = fakeCouponDb(tables(), options);
      await expect(loadPromoSnapshot({ db })).rejects.toThrow();
    }
  });

  test("the coupons table cannot be read: it does not exist yet, or the database blinked", async () => {
    for (const options of [
      { fail: (table: string) => table === "coupons" },
      { throws: (table: string) => table === "coupons" },
    ]) {
      const { db } = fakeCouponDb(tables(), options);
      await expect(loadPromoSnapshot({ db })).rejects.toThrow();
    }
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
      await expect(loadPromoSnapshot({ db })).rejects.toThrow();
    }
    const { db } = fakeCouponDb(tables(), {
      fail: (table) => table === "coupon_redemptions",
    });
    await expect(loadPromoSnapshot({ db })).resolves.toBeDefined();
  });
});

describe("the strict reader of the setting", () => {
  test("a row is its window; no row is the default; an unreadable value is the default", async () => {
    expect(await readPromoModalStrict(fakeCouponDb(tables()).db)).toEqual({
      ok: true,
      setting: windowValue(),
    });
    expect(
      await readPromoModalStrict(fakeCouponDb(tables({ app_settings: [] })).db),
    ).toEqual({ ok: true, setting: defaultPromoModal() });
    expect(
      await readPromoModalStrict(
        fakeCouponDb(tables({ app_settings: [settingRow("garbage")] })).db,
      ),
    ).toEqual({ ok: true, setting: defaultPromoModal() });
  });

  test("a database ERROR and a throw are `ok: false`, which is not the same as off", async () => {
    expect(
      await readPromoModalStrict(
        fakeCouponDb(tables(), { fail: (t) => t === "app_settings" }).db,
      ),
    ).toEqual({ ok: false });
    expect(
      await readPromoModalStrict(
        fakeCouponDb(tables(), { throws: (t) => t === "app_settings" }).db,
      ),
    ).toEqual({ ok: false });
  });

  test("the row's updated_at plays no part: another save time is the same window", async () => {
    const a = await readPromoModalStrict(
      fakeCouponDb(
        tables({
          app_settings: [settingRow(windowValue(), "2026-12-01T10:00:00Z")],
        }),
      ).db,
    );
    const b = await readPromoModalStrict(
      fakeCouponDb(
        tables({
          app_settings: [settingRow(windowValue(), "2026-12-09T08:30:00Z")],
        }),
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
