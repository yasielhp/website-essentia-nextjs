import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  fakeAdminDb,
  type Row,
  type Tables,
} from "@/lib/coupons/fake-coupon-admin-db";

/**
 * The door of a booking's coupon, run for real with the session check and the
 * database replaced: it is a dashboard action on ONE booking, so it keeps the
 * rule the browser's key used to keep (admin and staff any booking, a partner
 * only hers, anybody else none), and it asks BEFORE the use is read. A booking
 * she may not see answers `null`, the same as one with no coupon.
 *
 * Modules are put back afterwards: `mock.module` is process-wide.
 */

const ROOT = join(import.meta.dir, "..", "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

const ME = "77777777-7777-4777-8777-777777777777";
const SOMEONE = "44444444-4444-4444-8444-444444444444";
const MINE = "aaaaaaaa-0000-4000-8000-000000000001";
const THEIRS = "aaaaaaaa-0000-4000-8000-000000000002";
const NO_COUPON = "aaaaaaaa-0000-4000-8000-000000000003";
const COUPON = "c0000001-0000-4000-8000-000000000001";

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  guard: { ...(await import("@/lib/auth-guard")) },
};

let role: string | null = "partner";
let store: ReturnType<typeof fakeAdminDb>;
let fetchBookingCoupon: typeof import("@/actions/booking-coupon-view").fetchBookingCoupon;

beforeAll(async () => {
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => ({ database: store.db }),
  }));
  mock.module("@/lib/auth-guard", () => ({
    ...real.guard,
    requireRole: async (
      token: unknown,
      allowed: string[] = ["admin", "staff", "partner"],
    ) => {
      if (!token || !role) {
        throw new real.guard.AuthError("Authentication required", 401);
      }
      if (!allowed.includes(role)) {
        throw new real.guard.AuthError("Insufficient permissions", 403);
      }
      return { userId: ME, email: null, verifiedEmail: null, role };
    },
  }));
  ({ fetchBookingCoupon } = await import("@/actions/booking-coupon-view"));
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/lib/auth-guard", () => real.guard);
});

const redemption = (bookingId: string, over: Row = {}): Row => ({
  id: `d${bookingId.slice(1)}`,
  coupon_id: COUPON,
  booking_id: bookingId,
  email: "ana@example.com",
  code: "BIENVENIDA10",
  list_cents: 5000,
  discount_cents: 700,
  final_cents: 4300,
  created_at: "2026-11-28T10:00:00.000Z",
  ...over,
});

function seed(): Tables {
  return {
    bookings: [
      { id: MINE, status: "confirmed", partner_id: ME },
      { id: THEIRS, status: "confirmed", partner_id: SOMEONE },
      { id: NO_COUPON, status: "confirmed", partner_id: ME },
    ],
    coupon_redemptions: [redemption(MINE), redemption(THEIRS)],
  };
}

const VIEW = {
  code: "BIENVENIDA10",
  listCents: 5000,
  discountCents: 700,
  finalCents: 4300,
  live: true,
};

/** Whether the table of uses was asked at all. */
const readUses = () =>
  store.log.some((query) => query.table === "coupon_redemptions");

beforeEach(() => {
  role = "partner";
  store = fakeAdminDb(seed());
});

describe("who may see a booking's coupon", () => {
  test("a partner sees it on her own booking", async () => {
    expect(await fetchBookingCoupon("token", MINE)).toEqual(VIEW);
  });

  test("a partner asking for somebody else's booking gets null, and the uses are never read", async () => {
    expect(await fetchBookingCoupon("token", THEIRS)).toBeNull();
    expect(readUses()).toBe(false);
  });

  test("admin and staff see any booking's", async () => {
    for (const who of ["admin", "staff"]) {
      role = who;
      store = fakeAdminDb(seed());
      expect(await fetchBookingCoupon("token", THEIRS)).toEqual(VIEW);
      expect(await fetchBookingCoupon("token", MINE)).toEqual(VIEW);
    }
  });

  test("no session, a client's session or no token: null, and nothing is read", async () => {
    expect(await fetchBookingCoupon(null, MINE)).toBeNull();
    role = "client";
    expect(await fetchBookingCoupon("token", MINE)).toBeNull();
    role = null;
    expect(await fetchBookingCoupon("token", MINE)).toBeNull();
    expect(store.log).toEqual([]);
  });

  test("an id that is not a uuid, or a booking that does not exist: null", async () => {
    expect(await fetchBookingCoupon("token", "1")).toBeNull();
    expect(await fetchBookingCoupon("token", "")).toBeNull();
    expect(
      await fetchBookingCoupon("token", "aaaaaaaa-0000-4000-8000-0000000000ff"),
    ).toBeNull();
    expect(readUses()).toBe(false);
  });

  test("a booking she may see with no coupon answers null, the same as one she may not see", async () => {
    expect(await fetchBookingCoupon("token", NO_COUPON)).toBeNull();
    expect(await fetchBookingCoupon("token", THEIRS)).toBeNull();
  });
});

describe("the page keeps working without the table", () => {
  test("before the migration: null, never an error", async () => {
    store = fakeAdminDb(seed(), {
      answer: (table) =>
        table === "coupon_redemptions"
          ? {
              data: null,
              error: {
                code: "42P01",
                message: 'relation "coupon_redemptions" does not exist',
              },
            }
          : undefined,
    });
    expect(await fetchBookingCoupon("token", MINE)).toBeNull();
  });

  test("a cancelled booking's use comes back not live", async () => {
    store = fakeAdminDb({
      ...seed(),
      bookings: [{ id: MINE, status: "cancelled", partner_id: ME }],
    });
    expect(await fetchBookingCoupon("token", MINE)).toEqual({
      ...VIEW,
      live: false,
    });
  });

  test("the booking the check itself cannot read: null, not a throw", async () => {
    store = fakeAdminDb(seed(), {
      answer: (table) =>
        table === "bookings"
          ? { data: null, error: { message: "permission denied" } }
          : undefined,
    });
    expect(await fetchBookingCoupon("token", MINE)).toBeNull();
    expect(readUses()).toBe(false);
  });
});

describe("what the door's source says", () => {
  test("the session check it calls with no list admits a partner (the mock above is not what decides it)", () => {
    expect(real.guard.DASHBOARD_ROLES).toEqual(["admin", "staff", "partner"]);
  });

  const source = read("app/actions/booking-coupon-view.ts");
  const exported = [...source.matchAll(/^export\s+(.*)$/gm)].map((m) => m[1]!);

  test("it is a module of actions: 'use server', async functions only", () => {
    expect(source.trimStart().startsWith('"use server"')).toBe(true);
    expect(exported).toHaveLength(1);
    expect(exported[0]).toMatch(/^async function fetchBookingCoupon\(/);
  });

  test("it asks bookingAccess exactly once, and before the use is read", () => {
    const asks = [...source.matchAll(/bookingAccess\(/g)];
    expect(asks).toHaveLength(1);
    const reads = source.indexOf("readBookingCoupon(bookingId)");
    expect(reads).toBeGreaterThan(-1);
    expect(asks[0]!.index!).toBeLessThan(reads);
    // And the session is checked before either.
    expect(source.indexOf("requireRole(accessToken)")).toBeLessThan(
      asks[0]!.index!,
    );
  });
});
