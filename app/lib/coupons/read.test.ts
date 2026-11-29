import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import { argsOf } from "@/lib/campaigns/fake-db";
import { newClientConditions } from "./eligibility";
import { fakeCouponDb } from "./fake-coupon-db";
import {
  fakeAdminDb,
  kindOf,
  type Answer,
  type Kind,
  type Row,
  type Tables,
} from "./fake-coupon-admin-db";
import { couponInputSchema } from "./input";
import { judgeCoupon } from "./validate";

/**
 * The administrator's reads (`listCoupons`, `getCoupon`, `listCouponUses`) run
 * for real through their door, with the session check and the database
 * replaced. What is under test: who may read (administrators only, and before
 * anything is read: the uses carry customers' addresses), that a use counts
 * while its booking is not cancelled (the predicate of `reserve_coupon` and of
 * the judge, checked here against the judge itself), that the remainder is
 * never negative, that a segment that is gone is flagged and one that could not
 * be looked up is NOT, and that every call answers within its limit.
 *
 * `coupons` and `coupon_redemptions` are in the live database (applied
 * 2026-11-28), but a test never touches it: see `fake-coupon-admin-db.ts` for
 * what the fake stands for and what only the real database shows. Modules are
 * put back afterwards.
 */

const ADMIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const C1 = "c0000001-0000-4000-8000-000000000001";
const C2 = "c0000002-0000-4000-8000-000000000002";
const C3 = "c0000003-0000-4000-8000-000000000003";
const SEGMENT = "6f1c2a3e-1111-4222-8333-444455556661";
const GONE = "6f1c2a3e-1111-4222-8333-444455556662";
const MISSING = "99999999-9999-4999-8999-999999999999";

const real = {
  guard: { ...(await import("@/lib/auth-guard")) },
  admin: { ...(await import("@/lib/insforge-admin")) },
};

let role: string | null = "admin";
let authHangs = false;
let asked: { token: unknown; allowed: unknown }[] = [];
let store: ReturnType<typeof fakeAdminDb>;
let answer: (
  table: string,
  kind: Kind,
) => Answer | undefined | Promise<Answer | undefined> = () => undefined;

let listCoupons: typeof import("@/actions/coupons").listCoupons;
let getCoupon: typeof import("@/actions/coupons").getCoupon;
let listCouponUses: typeof import("@/actions/coupons").listCouponUses;
let listCouponsCore: typeof import("./read").listCouponsCore;
let getCouponCore: typeof import("./read").getCouponCore;
let listCouponUsesCore: typeof import("./read").listCouponUsesCore;

beforeAll(async () => {
  mock.module("@/lib/auth-guard", () => ({
    ...real.guard,
    requireRole: async (token: unknown, allowed: string[]) => {
      asked.push({ token, allowed });
      if (authHangs) await new Promise(() => {});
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
  ({ listCoupons, getCoupon, listCouponUses } =
    await import("@/actions/coupons"));
  ({ listCouponsCore, getCouponCore, listCouponUsesCore } =
    await import("./read"));
});

afterAll(() => {
  mock.module("@/lib/auth-guard", () => real.guard);
  mock.module("@/lib/insforge-admin", () => real.admin);
});

const coupon = (over: Row = {}): Row => ({
  id: C1,
  code: "WELCOME10",
  name: "Welcome",
  discount_type: "percent",
  discount_value: 10,
  service_ids: [],
  tier_ids: [],
  starts_at: null,
  ends_at: null,
  max_redemptions: null,
  max_per_client: 1,
  eligibility: { kind: "everyone" },
  active: true,
  created_at: "2026-11-01T09:00:00+00:00",
  updated_at: "2026-11-02T09:00:00+00:00",
  created_by: ADMIN,
  ...over,
});

let serial = 0;
/** A use of a coupon whose booking has this status (`undefined`: no booking row). */
function redeem(couponId: string, status: string | undefined, over: Row = {}) {
  const n = ++serial;
  const booking = `b${String(n).padStart(7, "0")}`;
  if (status !== undefined) {
    store.tables.bookings!.push({ id: booking, status });
  }
  store.tables.coupon_redemptions!.push({
    id: `r${String(n).padStart(7, "0")}`,
    coupon_id: couponId,
    booking_id: booking,
    email: "ana@x.com",
    code: "WELCOME10",
    list_cents: 7_000,
    discount_cents: 700,
    final_cents: 6_300,
    created_at: `2026-11-${String(10 + (n % 15)).padStart(2, "0")}T10:00:00+00:00`,
    ...over,
  });
}

beforeEach(() => {
  role = "admin";
  authHangs = false;
  asked = [];
  serial = 0;
  answer = () => undefined;
  const tables: Tables = {
    coupons: [],
    coupon_redemptions: [],
    bookings: [],
    campaign_segments: [{ id: SEGMENT }],
  };
  store = fakeAdminDb(tables, { answer: (t, k) => answer(t, k) });
});

const put = (...rows: Row[]) => store.tables.coupons!.push(...rows);
const quiet = () => spyOn(console, "error").mockImplementation(() => {});
const on = (table: string) => store.log.filter((q) => q.table === table);

const reads: [string, () => Promise<unknown>][] = [
  ["list", () => listCoupons("token")],
  ["read one", () => getCoupon("token", C1)],
  ["list the uses of", () => listCouponUses("token", C1)],
];

describe("who may read coupons", () => {
  const others: [string, string | null][] = [
    ["staff", "staff"],
    ["a partner", "partner"],
    ["a client with an account", "contact"],
    ["nobody (no profile behind the token)", null],
  ];
  for (const [who, as] of others) {
    for (const [what, attempt] of reads) {
      test(`${who} cannot ${what} coupons: forbidden, and nothing is read`, async () => {
        put(coupon());
        redeem(C1, "confirmed");
        role = as;
        expect(await attempt()).toEqual({ ok: false, error: "forbidden" });
        expect(store.log).toHaveLength(0);
      });
    }
  }

  test("no token at all is the same answer", async () => {
    for (const reply of [
      await listCoupons(null),
      await getCoupon(null, C1),
      await listCouponUses(null, C1),
    ]) {
      expect(reply).toEqual({ ok: false, error: "forbidden" });
    }
    expect(store.log).toHaveLength(0);
  });

  test("an administrator is asked for as one: the token and the admin role, nothing broader", async () => {
    await listCoupons("token");
    expect(asked).toEqual([
      { token: "token", allowed: real.guard.ADMIN_ROLES },
    ]);
  });

  test("the role is checked BEFORE the id: a stranger gets forbidden, not 'invalid'", async () => {
    role = "staff";
    expect(await getCoupon("token", "not-an-id")).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await listCouponUses("token", "not-an-id")).toEqual({
      ok: false,
      error: "forbidden",
    });
  });
});

describe("listCoupons", () => {
  test("every coupon, newest first, in the form's own words, with the money in cents", async () => {
    put(
      coupon({
        id: C1,
        code: "OLDEST",
        created_at: "2026-10-01T09:00:00+00:00",
      }),
      coupon({
        id: C2,
        code: "FIXED5",
        discount_type: "fixed",
        discount_value: 500,
        service_ids: ["manual-therapies"],
        tier_ids: [MISSING],
        starts_at: "2026-12-01T00:00:00+00:00",
        ends_at: "2026-12-31T23:59:59+00:00",
        max_redemptions: 50,
        max_per_client: 2,
        active: false,
        created_at: "2026-11-20T09:00:00+00:00",
        updated_at: "2026-11-21T09:00:00+00:00",
      }),
    );
    const reply = await listCoupons("token");
    expect(reply.ok).toBe(true);
    if (!reply.ok) return;
    expect(reply.coupons.map((c) => c.code)).toEqual(["FIXED5", "OLDEST"]);
    expect(reply.coupons[0]).toEqual({
      id: C2,
      code: "FIXED5",
      name: "Welcome",
      discountType: "fixed",
      discountValue: 500,
      serviceIds: ["manual-therapies"],
      tierIds: [MISSING],
      startsAt: "2026-12-01T00:00:00.000Z",
      endsAt: "2026-12-31T23:59:59.000Z",
      maxRedemptions: 50,
      maxPerClient: 2,
      eligibility: { kind: "everyone" },
      eligibilityKey: "everyone",
      segmentMissing: false,
      active: false,
      createdAt: "2026-11-20T09:00:00.000Z",
      updatedAt: "2026-11-21T09:00:00.000Z",
      uses: 0,
      usesLeft: 50,
    });
  });

  test("no coupons is an empty list, and the uses are not even read", async () => {
    expect(await listCoupons("token")).toEqual({ ok: true, coupons: [] });
    expect(on("coupon_redemptions")).toHaveLength(0);
  });

  test("a use counts while its booking is not cancelled: every other status counts, a cancelled one frees it", async () => {
    put(coupon({ max_redemptions: 10 }));
    for (const status of [
      "pending",
      "confirmed",
      "completed",
      "draft",
      "no_show",
    ]) {
      redeem(C1, status);
    }
    redeem(C1, "cancelled");
    redeem(C1, "cancelled");
    const reply = await listCoupons("token");
    if (!reply.ok) throw new Error("expected a list");
    expect(reply.coupons[0]).toMatchObject({ uses: 5, usesLeft: 5 });
  });

  test("a booking that is cancelled later frees its use at once", async () => {
    put(coupon({ max_redemptions: 1 }));
    redeem(C1, "pending");
    const before = await listCoupons("token");
    expect(before.ok && before.coupons[0]).toMatchObject({
      uses: 1,
      usesLeft: 0,
    });
    store.tables.bookings![0]!.status = "cancelled";
    const after = await listCoupons("token");
    expect(after.ok && after.coupons[0]).toMatchObject({
      uses: 0,
      usesLeft: 1,
    });
  });

  test("a use whose booking cannot be seen counts: the doubt goes against the coupon, as in the judge", async () => {
    put(coupon({ max_redemptions: 3 }));
    redeem(C1, undefined);
    const reply = await listCoupons("token");
    expect(reply.ok && reply.coupons[0]).toMatchObject({
      uses: 1,
      usesLeft: 2,
    });
  });

  test("the uses of each coupon are its own", async () => {
    put(
      coupon({ id: C1, code: "ONE", max_redemptions: 5 }),
      coupon({ id: C2, code: "TWO", max_redemptions: 5 }),
      coupon({ id: C3, code: "THREE" }),
    );
    redeem(C1, "confirmed");
    redeem(C2, "confirmed");
    redeem(C2, "pending");
    const reply = await listCoupons("token");
    if (!reply.ok) throw new Error("expected a list");
    const byCode = Object.fromEntries(
      reply.coupons.map((c) => [c.code, [c.uses, c.usesLeft]]),
    );
    expect(byCode).toEqual({ ONE: [1, 4], TWO: [2, 3], THREE: [0, null] });
  });

  test("the remainder is never negative: a coupon one over its limit (a booking that came back to life) shows 0 left", async () => {
    put(coupon({ max_redemptions: 2 }));
    redeem(C1, "confirmed");
    redeem(C1, "confirmed");
    redeem(C1, "confirmed");
    const reply = await listCoupons("token");
    expect(reply.ok && reply.coupons[0]).toMatchObject({
      uses: 3,
      usesLeft: 0,
    });
  });

  test("a coupon with no limit has no remainder, however much it is used", async () => {
    put(coupon({ max_redemptions: null }));
    redeem(C1, "confirmed");
    const reply = await listCoupons("token");
    expect(reply.ok && reply.coupons[0]).toMatchObject({
      uses: 1,
      usesLeft: null,
      maxRedemptions: null,
    });
  });

  test("the uses are counted whole, past the thousand rows the database answers at a time", async () => {
    put(coupon({ max_redemptions: 5_000 }));
    for (let i = 0; i < 2_300; i++)
      redeem(C1, i % 5 === 0 ? "cancelled" : "confirmed");
    const reply = await listCoupons("token");
    // 460 of the 2300 are cancelled.
    expect(reply.ok && reply.coupons[0]).toMatchObject({
      uses: 1_840,
      usesLeft: 3_160,
    });
    // Pages, with a total order (the id) so none repeats or is skipped.
    const pages = on("coupon_redemptions");
    expect(pages.length).toBeGreaterThanOrEqual(3);
    expect(argsOf(pages[0]!.chain, "order")?.[0]).toBe("id");
  });

  test("the eligibility is said by its label, and the unreadable one reaches nobody and says so", async () => {
    put(
      coupon({ id: C1, code: "A", eligibility: { kind: "everyone" } }),
      coupon({
        id: C2,
        code: "B",
        eligibility: { kind: "conditions", conditions: newClientConditions() },
      }),
      coupon({
        id: C3,
        code: "C",
        eligibility: { kind: "segment", segmentId: SEGMENT },
      }),
      coupon({
        id: "c0000004-0000-4000-8000-000000000004",
        code: "D",
        eligibility: { kind: "mystery" },
      }),
    );
    const reply = await listCoupons("token");
    if (!reply.ok) throw new Error("expected a list");
    const by = Object.fromEntries(reply.coupons.map((c) => [c.code, c]));
    expect(by.A).toMatchObject({ eligibilityKey: "everyone" });
    expect(by.B).toMatchObject({ eligibilityKey: "new" });
    expect(by.C).toMatchObject({
      eligibilityKey: "segment",
      eligibility: { kind: "segment", segmentId: SEGMENT },
      segmentMissing: false,
    });
    expect(by.D).toMatchObject({
      eligibilityKey: "unreadable",
      eligibility: null,
      segmentMissing: false,
    });
  });

  test("a coupon whose segment is gone is flagged, one whose segment exists is not, and one with no segment never is", async () => {
    put(
      coupon({
        id: C1,
        code: "GONE",
        eligibility: { kind: "segment", segmentId: GONE },
      }),
      coupon({
        id: C2,
        code: "THERE",
        eligibility: { kind: "segment", segmentId: SEGMENT },
      }),
      coupon({ id: C3, code: "NONE" }),
    );
    const reply = await listCoupons("token");
    if (!reply.ok) throw new Error("expected a list");
    expect(
      Object.fromEntries(reply.coupons.map((c) => [c.code, c.segmentMissing])),
    ).toEqual({ GONE: true, THERE: false, NONE: false });
  });

  test("a segment id stored in capitals is still found", async () => {
    put(
      coupon({
        eligibility: { kind: "segment", segmentId: SEGMENT.toUpperCase() },
      }),
    );
    const reply = await listCoupons("token");
    expect(reply.ok && reply.coupons[0]!.segmentMissing).toBe(false);
  });

  test("the segments are looked up in one read, and only the ones the coupons name", async () => {
    put(
      coupon({
        id: C1,
        code: "A",
        eligibility: { kind: "segment", segmentId: SEGMENT },
      }),
      coupon({
        id: C2,
        code: "B",
        eligibility: { kind: "segment", segmentId: SEGMENT },
      }),
      coupon({ id: C3, code: "C" }),
    );
    await listCoupons("token");
    const lookups = on("campaign_segments");
    expect(lookups).toHaveLength(1);
    expect(argsOf(lookups[0]!.chain, "in")).toEqual(["id", [SEGMENT]]);
  });

  test("a coupon with no segment reads no segments at all", async () => {
    put(coupon());
    await listCoupons("token");
    expect(on("campaign_segments")).toHaveLength(0);
  });

  test("a segment that could not be looked up fails the list: it is never shown as missing", async () => {
    const loud = quiet();
    put(coupon({ eligibility: { kind: "segment", segmentId: SEGMENT } }));
    answer = (table) =>
      table === "campaign_segments"
        ? { data: null, error: { message: "boom" } }
        : undefined;
    const reply = await listCoupons("token");
    loud.mockRestore();
    expect(reply).toEqual({ ok: false, error: "failed" });
  });

  test("uses that could not be read fail the list: a count is never shown as zero", async () => {
    const loud = quiet();
    put(coupon());
    answer = (table) =>
      table === "coupon_redemptions"
        ? { data: null, error: { message: "boom" } }
        : undefined;
    expect(await listCoupons("token")).toEqual({ ok: false, error: "failed" });
    loud.mockRestore();
  });

  test("the database's own words stay in the log, not in the answer", async () => {
    const loud = quiet();
    answer = () => ({
      data: null,
      error: { message: 'relation "coupons" does not exist' },
    });
    const reply = await listCoupons("token");
    // A paged read throws an Error carrying the database's words.
    const logged = loud.mock.calls
      .flat(3)
      .map((item) => (item instanceof Error ? item.message : String(item)))
      .join(" ");
    loud.mockRestore();
    expect(reply).toEqual({ ok: false, error: "failed" });
    expect(logged).toContain("does not exist");
  });

  test("it only reads: nothing is written", async () => {
    put(coupon());
    redeem(C1, "confirmed");
    await listCoupons("token");
    expect(store.log.every((q) => kindOf(q.chain) === "select")).toBe(true);
  });
});

describe("getCoupon", () => {
  test("one coupon with the same counts as the list", async () => {
    put(
      coupon({ id: C1, max_redemptions: 4 }),
      coupon({ id: C2, code: "OTHER", max_redemptions: 4 }),
    );
    redeem(C1, "confirmed");
    redeem(C1, "cancelled");
    redeem(C2, "confirmed");
    redeem(C2, "confirmed");
    const reply = await getCoupon("token", C1);
    expect(reply).toMatchObject({
      ok: true,
      coupon: { id: C1, code: "WELCOME10", uses: 1, usesLeft: 3 },
    });
    // Only this coupon's uses are read.
    expect(argsOf(on("coupon_redemptions")[0]!.chain, "eq")).toEqual([
      "coupon_id",
      C1,
    ]);
  });

  test("the id may come in capitals", async () => {
    put(coupon());
    expect(await getCoupon("token", C1.toUpperCase())).toMatchObject({
      ok: true,
    });
  });

  test("a coupon that is not there is not_found", async () => {
    put(coupon());
    expect(await getCoupon("token", MISSING)).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  test.each([
    [""],
    ["1"],
    [`${C1}'`],
    ["00000000-0000-0000-0000-000000000000"],
    [null],
    [undefined],
  ])("%p is not an id: invalid, and nothing is read", async (id) => {
    expect(await getCoupon("token", id as unknown as string)).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(store.log).toHaveLength(0);
  });

  test("a segment that is gone is flagged on the one coupon too", async () => {
    put(coupon({ eligibility: { kind: "segment", segmentId: GONE } }));
    const reply = await getCoupon("token", C1);
    expect(reply.ok && reply.coupon.segmentMissing).toBe(true);
  });

  test("what is read can be sent back as it came: the form's fields of a view pass the form's own schema", async () => {
    put(
      coupon({
        starts_at: "2026-12-01T00:00:00+00:00",
        ends_at: "2026-12-31T23:59:59.123456+00:00",
        service_ids: ["manual-therapies"],
        tier_ids: [MISSING],
        max_redemptions: 30,
        max_per_client: 2,
        eligibility: {
          kind: "conditions",
          conditions: newClientConditions({
            newClients: true,
            newsletterOnly: true,
          }),
        },
      }),
    );
    const reply = await getCoupon("token", C1);
    if (!reply.ok) throw new Error("expected a coupon");
    const {
      code,
      name,
      discountType,
      discountValue,
      serviceIds,
      tierIds,
      startsAt,
      endsAt,
      maxRedemptions,
      maxPerClient,
      eligibility,
      active,
    } = reply.coupon;
    const parsed = couponInputSchema.safeParse({
      code,
      name,
      discountType,
      discountValue,
      serviceIds,
      tierIds,
      startsAt,
      endsAt,
      maxRedemptions,
      maxPerClient,
      eligibility,
      active,
    });
    expect(parsed.success).toBe(true);
  });

  test("a coupon that cannot be read answers failed, never a half view", async () => {
    const loud = quiet();
    put(coupon());
    answer = (table) =>
      table === "coupons"
        ? { data: null, error: { message: "boom" } }
        : undefined;
    expect(await getCoupon("token", C1)).toEqual({
      ok: false,
      error: "failed",
    });
    loud.mockRestore();
  });
});

describe("listCouponUses", () => {
  test("the uses, newest first, with what the screen needs: who, the booking, the amounts in cents, the date, and what became of it", async () => {
    put(coupon());
    redeem(C1, "confirmed", {
      id: "r-old",
      email: "old@x.com",
      created_at: "2026-11-10T10:00:00+00:00",
    });
    redeem(C1, "cancelled", {
      id: "r-new",
      email: "new@x.com",
      created_at: "2026-11-20T10:00:00+00:00",
      list_cents: 8_000,
      discount_cents: 1_000,
      final_cents: 7_000,
    });
    const reply = await listCouponUses("token", C1);
    if (!reply.ok) throw new Error("expected the uses");
    expect(reply.truncated).toBe(false);
    expect(reply.uses.map((u) => u.id)).toEqual(["r-new", "r-old"]);
    expect(reply.uses[0]).toEqual({
      id: "r-new",
      bookingId: expect.any(String),
      email: "new@x.com",
      code: "WELCOME10",
      listCents: 8_000,
      discountCents: 1_000,
      finalCents: 7_000,
      createdAt: "2026-11-20T10:00:00.000Z",
      bookingStatus: "cancelled",
      live: false,
    });
    expect(reply.uses[1]).toMatchObject({
      bookingStatus: "confirmed",
      live: true,
    });
  });

  test("a use whose booking cannot be seen is in the list, and counts", async () => {
    put(coupon());
    redeem(C1, undefined);
    const reply = await listCouponUses("token", C1);
    expect(reply.ok && reply.uses[0]).toMatchObject({
      bookingStatus: null,
      live: true,
    });
  });

  test("only this coupon's uses", async () => {
    put(coupon({ id: C1 }), coupon({ id: C2, code: "TWO" }));
    redeem(C1, "confirmed");
    redeem(C2, "confirmed");
    const reply = await listCouponUses("token", C1);
    expect(reply.ok && reply.uses).toHaveLength(1);
  });

  test("500 at most, and it says there were more instead of cutting the list in silence", async () => {
    put(coupon());
    for (let i = 0; i < 520; i++) {
      redeem(C1, "confirmed", {
        id: `r-${String(i).padStart(4, "0")}`,
        created_at: new Date(Date.UTC(2026, 10, 1) + i * 60_000).toISOString(),
      });
    }
    const reply = await listCouponUses("token", C1);
    if (!reply.ok) throw new Error("expected the uses");
    expect(reply.uses).toHaveLength(500);
    expect(reply.truncated).toBe(true);
    // Newest first: the oldest twenty are the ones left out.
    expect(reply.uses[0]!.id).toBe("r-0519");
    expect(reply.uses[499]!.id).toBe("r-0020");
  });

  test("exactly 500 is not truncated", async () => {
    put(coupon());
    for (let i = 0; i < 500; i++) redeem(C1, "confirmed");
    const reply = await listCouponUses("token", C1);
    expect(reply.ok && reply.truncated).toBe(false);
    expect(reply.ok && reply.uses).toHaveLength(500);
  });

  test("the read asks newest first with a total order (the id breaks ties), and for one more than it shows", async () => {
    put(coupon());
    await listCouponUses("token", C1);
    const query = on("coupon_redemptions")[0]!;
    expect(
      query.chain
        .filter((s) => s.name === "order")
        .map((s) => [
          s.args[0],
          (s.args[1] as { ascending: boolean }).ascending,
        ]),
    ).toEqual([
      ["created_at", false],
      ["id", false],
    ]);
    expect(argsOf(query.chain, "limit")).toEqual([501]);
  });

  test("a coupon with no uses is an empty list; one that does not exist is not_found", async () => {
    put(coupon());
    expect(await listCouponUses("token", C1)).toEqual({
      ok: true,
      uses: [],
      truncated: false,
      totals: { uses: 0, discountCents: 0, paidCents: 0 },
    });
    expect(await listCouponUses("token", MISSING)).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  test.each([[""], ["1"], [null], ["00000000-0000-0000-0000-000000000000"]])(
    "%p is not an id: invalid, and nothing is read",
    async (id) => {
      expect(await listCouponUses("token", id as unknown as string)).toEqual({
        ok: false,
        error: "invalid",
      });
      expect(store.log).toHaveLength(0);
    },
  );
});

describe("the totals of a coupon", () => {
  /** A use whose booking holds this much (euros, as the column holds it). */
  function paid(
    status: string,
    paymentStatus: string,
    amountPaid: number | string | null,
    discountCents = 700,
  ) {
    redeem(C1, status, { discount_cents: discountCents });
    const booking = store.tables.bookings!.at(-1)!;
    booking.payment_status = paymentStatus;
    booking.amount_paid_eur = amountPaid;
  }

  const totals = async () => {
    const reply = await listCouponUses("token", C1);
    if (!reply.ok) throw new Error(`expected the uses, got ${reply.error}`);
    return reply.totals;
  };

  test("uses, what was taken off and what those bookings hold, over every live use", async () => {
    put(coupon());
    paid("confirmed", "paid", 63);
    paid("completed", "paid", "63.00", 700);
    paid("pending", "pending", 0, 500);
    expect(await totals()).toEqual({
      uses: 3,
      discountCents: 1_900,
      paidCents: 12_600,
    });
  });

  test("a cancelled booking adds nothing: not a use, not a discount, not what it was paid", async () => {
    put(coupon());
    paid("confirmed", "paid", 63);
    paid("cancelled", "paid", 63, 700);
    expect(await totals()).toEqual({
      uses: 1,
      discountCents: 700,
      paidCents: 6_300,
    });
  });

  test("a booking marked refunded holds nothing even when it is live again; a part refund holds what is left", async () => {
    put(coupon());
    // A refunded booking's amount_paid_eur is the total RETURNED, not held.
    paid("confirmed", "refunded", 63);
    // A part refund already lowered amount_paid_eur: the rest stays income.
    paid("confirmed", "paid", 31.5);
    expect(await totals()).toMatchObject({ uses: 2, paidCents: 3_150 });
  });

  test("whatever cannot be read as money holds nothing, and is never negative", async () => {
    put(coupon());
    paid("confirmed", "paid", null);
    paid("confirmed", "paid", -5);
    paid("confirmed", "paid", "not money");
    redeem(C1, undefined); // a booking nobody can see
    expect(await totals()).toMatchObject({ uses: 4, paidCents: 0 });
  });

  test("cents are whole: euros are converted once, as rounded cents", async () => {
    put(coupon());
    paid("confirmed", "paid", 4.35);
    paid("confirmed", "paid", 0.1);
    paid("confirmed", "paid", 0.2);
    expect((await totals()).paidCents).toBe(435 + 10 + 20);
  });

  test("they add up ALL the live uses, not the 500 the list shows", async () => {
    put(coupon());
    for (let i = 0; i < 620; i++) paid("confirmed", "paid", 10, 100);
    for (let i = 0; i < 30; i++) paid("cancelled", "paid", 10, 100);
    const reply = await listCouponUses("token", C1);
    if (!reply.ok) throw new Error("expected the uses");
    expect(reply.uses).toHaveLength(500);
    expect(reply.truncated).toBe(true);
    expect(reply.totals).toEqual({
      uses: 620,
      discountCents: 62_000,
      paidCents: 620_000,
    });
  });

  test("they are read past the thousand rows the database answers at a time, in their own read", async () => {
    put(coupon());
    for (let i = 0; i < 2_300; i++) paid("confirmed", "paid", 1, 10);
    const reply = await listCouponUses("token", C1);
    if (!reply.ok) throw new Error("expected the uses");
    expect(reply.totals).toEqual({
      uses: 2_300,
      discountCents: 23_000,
      paidCents: 230_000,
    });
    // The display list is one read of 501; the totals are pages with a total
    // order, asking for the booking's money.
    const reads = on("coupon_redemptions");
    const display = reads.filter((q) =>
      q.chain.some((s) => s.name === "limit"),
    );
    const pages = reads.filter((q) => q.chain.some((s) => s.name === "range"));
    expect(display).toHaveLength(1);
    expect(pages.length).toBeGreaterThanOrEqual(3);
    expect(argsOf(pages[0]!.chain, "order")?.[0]).toBe("id");
    expect(String(argsOf(pages[0]!.chain, "select")?.[0])).toContain(
      "bookings(status, payment_status, amount_paid_eur)",
    );
    expect(argsOf(pages[0]!.chain, "eq")).toEqual(["coupon_id", C1]);
  });

  test("its uses are the very number the list gives the coupon", async () => {
    put(coupon({ max_redemptions: 10 }));
    paid("confirmed", "paid", 63);
    paid("cancelled", "paid", 63);
    redeem(C1, undefined);
    const listed = await listCoupons("token");
    expect((await totals()).uses).toBe(
      listed.ok ? listed.coupons[0]!.uses : -1,
    );
  });

  test("another coupon's uses are not added", async () => {
    put(coupon(), coupon({ id: C2, code: "TWO" }));
    paid("confirmed", "paid", 63);
    redeem(C2, "confirmed");
    expect(await totals()).toMatchObject({ uses: 1, paidCents: 6_300 });
  });

  test("totals that cannot be read fail the call: the list is never shown with made-up totals", async () => {
    const loud = quiet();
    put(coupon());
    redeem(C1, "confirmed");
    answer = (table, kind) =>
      table === "coupon_redemptions" &&
      kind === "select" &&
      store.log.some((q) => q.chain.some((s) => s.name === "limit"))
        ? { data: null, error: { message: "boom" } }
        : undefined;
    expect(await listCouponUses("token", C1)).toEqual({
      ok: false,
      error: "failed",
    });
    loud.mockRestore();
  });
});

describe("a table longer than a read can hold", () => {
  /** 10 001 uses with no booking behind them: one more than `readAllPages` takes. */
  const fill = (n: number) => {
    for (let i = 0; i < n; i++) redeem(C1, undefined);
  };

  test("the list says too_large, in its own key, and not 'failed'", async () => {
    const loud = quiet();
    put(coupon());
    fill(10_001);
    expect(await listCoupons("token")).toEqual({
      ok: false,
      error: "too_large",
    });
    loud.mockRestore();
  });

  test("so do one coupon and the totals of its uses", async () => {
    const loud = quiet();
    put(coupon());
    fill(10_001);
    expect(await getCoupon("token", C1)).toEqual({
      ok: false,
      error: "too_large",
    });
    expect(await listCouponUses("token", C1)).toEqual({
      ok: false,
      error: "too_large",
    });
    loud.mockRestore();
  });

  test("exactly 10 000 is still read whole", async () => {
    put(coupon());
    fill(10_000);
    const reply = await listCoupons("token");
    expect(reply.ok && reply.coupons[0]!.uses).toBe(10_000);
  });

  test("it is the cap that says so: a database that fails is still 'failed'", async () => {
    const loud = quiet();
    put(coupon());
    answer = (table) =>
      table === "coupon_redemptions"
        ? { data: null, error: { message: "read stopped past 10000 rows" } }
        : undefined;
    // The words of a database error are not the cap's: they come back as
    // 'read failed: ...' from `readAllPages`, whatever they say.
    expect(await listCoupons("token")).toEqual({ ok: false, error: "failed" });
    loud.mockRestore();
  });
});

describe("the deadline stops the reading", () => {
  const pause = (ms: number) =>
    new Promise<void>((done) => setTimeout(done, ms));

  test("a slow table stops being asked for pages once the time is up, instead of being read to the end in the background", async () => {
    const loud = quiet();
    put(coupon());
    for (let i = 0; i < 3_500; i++) redeem(C1, undefined);
    // Each page takes 25 ms: five pages would take over 100 ms.
    answer = async (table) => {
      if (table === "coupon_redemptions") await pause(25);
      return undefined;
    };
    const reply = await listCouponsCore("token", { deadlineMs: 30 });
    expect(reply).toEqual({ ok: false, error: "timeout" });
    // Long enough for the whole table to have been read, if nothing stopped it.
    await pause(200);
    loud.mockRestore();
    expect(on("coupon_redemptions").length).toBeLessThanOrEqual(2);
  });

  test("with time to spare the same table is read whole, past the cap of the first page", async () => {
    put(coupon());
    for (let i = 0; i < 3_500; i++) redeem(C1, undefined);
    const reply = await listCoupons("token");
    expect(reply.ok && reply.coupons[0]!.uses).toBe(3_500);
    // Four pages with rows and the empty one that ends the read.
    expect(on("coupon_redemptions")).toHaveLength(5);
  });
});

describe("the same predicate as the judge", () => {
  const NOW = new Date("2026-12-01T10:00:00Z");

  test("for every status a booking can have, the dashboard says the coupon is used up exactly when the judge does", async () => {
    const statuses = [
      "draft",
      "pending",
      "confirmed",
      "completed",
      "no_show",
      "cancelled",
      undefined,
    ];
    for (const status of statuses) {
      store = fakeAdminDb(
        {
          coupons: [],
          coupon_redemptions: [],
          bookings: [],
          campaign_segments: [],
        },
        { answer: (t, k) => answer(t, k) },
      );
      put(coupon({ max_redemptions: 1 }));
      redeem(C1, status);

      const listed = await listCoupons("token");
      const left = listed.ok ? listed.coupons[0]!.usesLeft : -1;

      const judged = await judgeCoupon(
        {
          code: "WELCOME10",
          serviceId: "manual-therapies",
          tierId: "11111111-1111-4111-8111-111111111111",
          listCents: 7_000,
          onlineDiscountPercent: 0,
          email: "someone-else@x.com",
          now: NOW,
        },
        {
          db: fakeCouponDb({
            coupons: store.tables.coupons!,
            coupon_redemptions: store.tables.coupon_redemptions!,
            bookings: store.tables.bookings!,
          }).db,
        },
      );
      const usedUp = !judged.ok && judged.reason === "exhausted";
      expect({ status, usedUp }).toEqual({ status, usedUp: left === 0 });
    }
  });
});

describe("it always answers", () => {
  const never = () => new Promise<Answer>(() => {});

  test("a database that never answers is 'no answer in time', within the limit", async () => {
    const loud = quiet();
    answer = () => never();
    const started = Date.now();
    const replies = [
      await listCouponsCore("token", { deadlineMs: 40 }),
      await getCouponCore("token", C1, { deadlineMs: 40 }),
      await listCouponUsesCore("token", C1, { deadlineMs: 40 }),
    ];
    loud.mockRestore();
    expect(Date.now() - started).toBeLessThan(1_500);
    for (const reply of replies) {
      expect(reply).toEqual({ ok: false, error: "timeout" });
    }
  });

  test("a read that hangs midway stops the call: the next read is never sent", async () => {
    const loud = quiet();
    put(coupon({ eligibility: { kind: "segment", segmentId: SEGMENT } }));
    answer = (table) => (table === "coupon_redemptions" ? never() : undefined);
    const reply = await listCouponsCore("token", { deadlineMs: 40 });
    loud.mockRestore();
    expect(reply).toEqual({ ok: false, error: "timeout" });
    expect(on("campaign_segments")).toHaveLength(0);
  });

  test("a session check that never answers is the same, and nothing was read", async () => {
    const loud = quiet();
    authHangs = true;
    expect(await listCouponsCore("token", { deadlineMs: 40 })).toEqual({
      ok: false,
      error: "timeout",
    });
    loud.mockRestore();
    expect(store.log).toHaveLength(0);
  });

  test("a client that throws is an answer too", async () => {
    const loud = quiet();
    answer = () => {
      throw new Error("socket hang up");
    };
    expect(await listCoupons("token")).toEqual({ ok: false, error: "failed" });
    loud.mockRestore();
  });

  test("the limit is the server's, not an argument of the action", () => {
    expect(listCoupons.length).toBe(1);
    expect(getCoupon.length).toBe(2);
    expect(listCouponUses.length).toBe(2);
  });
});
