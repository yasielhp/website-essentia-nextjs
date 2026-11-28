import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import {
  fakeAdminDb,
  type Answer,
  type Kind,
  type Tables,
} from "@/lib/coupons/fake-coupon-admin-db";
import type { CouponInput } from "@/lib/coupons/save";

/**
 * The coupon actions tell the promotional window. The window announces a
 * coupon by its code and the site serves it from a cache under the tag
 * `promo-modal`, so creating, editing or switching a coupon (which can change
 * whether the window may show it) drops that tag, once, in the same call; a
 * refusal never does; the reads never do; and a tag that cannot be dropped
 * never turns a saved coupon into an error.
 *
 * The coupon rules themselves are `app/lib/coupons/save.test.ts`'s: this runs
 * the real actions with the session check, the database and the cache replaced.
 * Modules are put back afterwards: `mock.module` is process-wide.
 */

const ADMIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const COUPON = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const TIER = "11111111-1111-4111-8111-111111111111";

const real = {
  cache: { ...(await import("next/cache")) },
  guard: { ...(await import("@/lib/auth-guard")) },
  admin: { ...(await import("@/lib/insforge-admin")) },
};

let role: string | null = "admin";
let dropped: string[] = [];
let cacheFails = false;
let store: ReturnType<typeof fakeAdminDb>;
let answer: (
  table: string,
  kind: Kind,
) => Answer | Promise<Answer> | undefined = () => undefined;

let actions: typeof import("@/actions/coupons");

beforeAll(async () => {
  mock.module("next/cache", () => ({
    ...real.cache,
    updateTag: (tag: string) => {
      if (cacheFails) throw new Error("no cache here");
      dropped.push(tag);
    },
  }));
  mock.module("@/lib/auth-guard", () => ({
    ...real.guard,
    requireRole: async (token: unknown, allowed: string[]) => {
      if (!token || !role) {
        throw new real.guard.AuthError("Authentication required", 401);
      }
      if (!allowed.includes(role)) {
        throw new real.guard.AuthError("Insufficient permissions", 403);
      }
      return { userId: ADMIN, email: null, verifiedEmail: null, role };
    },
  }));
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => ({ database: store.db }),
  }));
  actions = await import("@/actions/coupons");
});

afterAll(() => {
  mock.module("next/cache", () => real.cache);
  mock.module("@/lib/auth-guard", () => real.guard);
  mock.module("@/lib/insforge-admin", () => real.admin);
});

const tables = (): Tables => ({
  service_settings: [{ id: "manual-therapies" }],
  service_tiers: [
    {
      id: TIER,
      service_id: "manual-therapies",
      price_eur: 80,
      price_center_eur: 90,
      active: true,
    },
  ],
  campaign_segments: [],
  coupons: [
    {
      id: COUPON,
      code: "BIENVENIDA10",
      name: "Welcome",
      updated_at: "2026-11-01T10:00:00.000Z",
    },
  ],
  coupon_redemptions: [],
  bookings: [],
});

beforeEach(() => {
  role = "admin";
  dropped = [];
  cacheFails = false;
  answer = () => undefined;
  store = fakeAdminDb(tables(), { answer: (t, k) => answer(t, k) });
});

const form = (over: Partial<CouponInput> = {}): CouponInput => ({
  code: "otro10",
  name: "Another",
  discountType: "percent",
  discountValue: 10,
  serviceIds: [],
  tierIds: [],
  startsAt: null,
  endsAt: null,
  maxRedemptions: null,
  maxPerClient: 1,
  eligibility: { kind: "everyone" },
  active: true,
  ...over,
});

describe("a coupon written tells the window, once", () => {
  test("creating one", async () => {
    const reply = await actions.createCoupon("token", form());
    expect(reply.ok).toBe(true);
    expect(dropped).toEqual(["promo-modal"]);
  });

  test("editing one", async () => {
    const reply = await actions.updateCoupon(
      "token",
      COUPON,
      form({ code: "BIENVENIDA10", name: "Renamed" }),
    );
    expect(reply.ok).toBe(true);
    expect(dropped).toEqual(["promo-modal"]);
  });

  test("switching one off, and on", async () => {
    expect((await actions.setCouponActive("token", COUPON, false)).ok).toBe(
      true,
    );
    expect(dropped).toEqual(["promo-modal"]);
    expect((await actions.setCouponActive("token", COUPON, true)).ok).toBe(
      true,
    );
    expect(dropped).toEqual(["promo-modal", "promo-modal"]);
  });

  test("a write the database may have completed (no SQLSTATE in its answer) counts: nobody knows", async () => {
    answer = (table, kind) =>
      table === "coupons" && kind === "update"
        ? { data: null, error: { message: "502 bad gateway" } }
        : undefined;
    const reply = await actions.setCouponActive("token", COUPON, false);
    expect(reply).toEqual({ ok: false, error: "failed" });
    expect(dropped).toEqual(["promo-modal"]);
  });
});

describe("what is not a write never touches it", () => {
  test("a refusal drops nothing: forbidden, invalid, taken, missing, stale", async () => {
    role = "staff";
    await actions.createCoupon("token", form());
    await actions.setCouponActive("token", COUPON, false);
    role = "admin";
    expect(await actions.createCoupon("token", { garbage: 1 })).toMatchObject({
      ok: false,
      error: "invalid",
    });
    expect(
      await actions.createCoupon("token", form({ code: "BIENVENIDA10" })),
    ).toMatchObject({ ok: false, error: "code_taken" });
    expect(
      await actions.setCouponActive(
        "token",
        "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        false,
      ),
    ).toMatchObject({ ok: false, error: "not_found" });
    expect(
      await actions.updateCoupon("token", COUPON, {
        ...form({ code: "BIENVENIDA10" }),
        expectedUpdatedAt: "2020-01-01T00:00:00.000Z",
      }),
    ).toMatchObject({ ok: false, error: "stale" });
    expect(dropped).toEqual([]);
  });

  test("reading never drops it", async () => {
    await actions.listCoupons("token");
    await actions.getCoupon("token", COUPON);
    await actions.listCouponUses("token", COUPON);
    expect(dropped).toEqual([]);
  });
});

test("a cache that cannot be dropped never turns a saved coupon into an error", async () => {
  cacheFails = true;
  const reply = await actions.createCoupon("token", form());
  expect(reply.ok).toBe(true);
  expect(store.tables.coupons).toHaveLength(2);
  expect(dropped).toEqual([]);
});
