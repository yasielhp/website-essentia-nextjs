import { describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fakeAdminDb, type Row, type Tables } from "./fake-coupon-admin-db";
import {
  BOOKING_COUPON_DEADLINE_MS,
  readBookingCoupon,
} from "./booking-coupon-view";
import { bookingCouponOf } from "./booking-coupon-view";
import { isLiveBookingStatus } from "./live-use";

/**
 * The coupon of one booking, read for the booking page. Run for real over a
 * fake database (a test never touches the live one, which has the tables since
 * 2026-11-28). Who may ask is the door's business, tested in
 * `app/actions/booking-coupon-view.test.ts`.
 *
 * What is held here: the use is read BY THE BOOKING (the table), not from
 * `bookings.coupon_id`; `live` is the one predicate of the whole feature; and
 * anything that goes wrong, above all the table not existing, is `null` and
 * never an error.
 */

const ROOT = join(import.meta.dir, "..", "..", "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

const BOOKING = "bbbbbbbb-0000-4000-8000-000000000001";
const OTHER = "bbbbbbbb-0000-4000-8000-000000000002";
const COUPON = "c0000001-0000-4000-8000-000000000001";

const redemption = (over: Row = {}): Row => ({
  id: "d0000001-0000-4000-8000-000000000001",
  coupon_id: COUPON,
  booking_id: BOOKING,
  email: "ana@example.com",
  code: "BIENVENIDA10",
  list_cents: 5000,
  discount_cents: 700,
  final_cents: 4300,
  created_at: "2026-11-28T10:00:00.000Z",
  ...over,
});

const tables = (status: string, uses: Row[] = [redemption()]): Tables => ({
  coupon_redemptions: uses,
  bookings: [
    { id: BOOKING, status, coupon_id: COUPON },
    { id: OTHER, status: "confirmed", coupon_id: null },
  ],
});

describe("the use of a booking", () => {
  test("a confirmed booking: the code and the three amounts in cents, live", async () => {
    const { db } = fakeAdminDb(tables("confirmed"));
    expect(await readBookingCoupon(BOOKING, { db })).toEqual({
      code: "BIENVENIDA10",
      listCents: 5000,
      discountCents: 700,
      finalCents: 4300,
      live: true,
    });
  });

  test("it asks the table for THIS booking's use, and never reads bookings.coupon_id", async () => {
    const { db, log } = fakeAdminDb(tables("confirmed"));
    await readBookingCoupon(BOOKING, { db });
    expect(log).toHaveLength(1);
    const [query] = log;
    expect(query!.table).toBe("coupon_redemptions");
    const steps = query!.chain.map((step) => [step.name, step.args]);
    expect(steps).toContainEqual(["eq", ["booking_id", BOOKING]]);
    const columns = String(
      query!.chain.find((step) => step.name === "select")!.args[0],
    );
    expect(columns).not.toContain("coupon_id");
    // Nothing but a read.
    expect(
      query!.chain.some((step) =>
        ["insert", "update", "upsert", "delete"].includes(step.name),
      ),
    ).toBe(false);
  });

  test("a booking with a coupon chosen but no use has no discount: nothing to show", async () => {
    // `bookings.coupon_id` is set, the use was never reserved (no order was
    // opened): the client has not been given the discount.
    const { db } = fakeAdminDb(tables("pending", []));
    expect(await readBookingCoupon(BOOKING, { db })).toBeNull();
  });

  test("another booking's use is not this one's", async () => {
    const { db } = fakeAdminDb(tables("confirmed"));
    expect(await readBookingCoupon(OTHER, { db })).toBeNull();
  });

  test("the answer is live for every status but cancelled, as the judge and the lock say it", async () => {
    for (const status of [
      "draft",
      "pending",
      "confirmed",
      "completed",
      "no_show",
      "cancelled",
      "a status nobody wrote yet",
    ]) {
      const { db } = fakeAdminDb(tables(status));
      const view = await readBookingCoupon(BOOKING, { db });
      expect({ status, live: view?.live }).toEqual({
        status,
        live: isLiveBookingStatus(status),
      });
    }
    const cancelled = await readBookingCoupon(BOOKING, {
      db: fakeAdminDb(tables("cancelled")).db,
    });
    expect(cancelled?.live).toBe(false);
  });

  test("a booking nobody can see counts as live: the doubt goes against the coupon", async () => {
    const { db } = fakeAdminDb({
      coupon_redemptions: [redemption()],
      bookings: [],
    });
    expect((await readBookingCoupon(BOOKING, { db }))?.live).toBe(true);
  });

  test("the embed as an object or as a list reads the same", () => {
    const row = {
      code: "X1",
      list_cents: 200,
      discount_cents: 100,
      final_cents: 100,
    };
    expect(
      bookingCouponOf({ ...row, bookings: { status: "cancelled" } })?.live,
    ).toBe(false);
    expect(
      bookingCouponOf({ ...row, bookings: [{ status: "cancelled" }] })?.live,
    ).toBe(false);
    expect(bookingCouponOf({ ...row, bookings: [] })?.live).toBe(true);
    expect(bookingCouponOf({ ...row, bookings: null })?.live).toBe(true);
  });
});

describe("a row that cannot be trusted shows nothing", () => {
  const row = {
    code: "X1",
    list_cents: 5000,
    discount_cents: 700,
    final_cents: 4300,
    bookings: { status: "confirmed" },
  };

  test("the good one reads", () => {
    expect(bookingCouponOf(row)).not.toBeNull();
    expect(bookingCouponOf(null)).toBeNull();
  });

  test("the sums the table's CHECK insists on: list = discount + final, discount > 0, final > 0", () => {
    expect(bookingCouponOf({ ...row, list_cents: 5001 })).toBeNull();
    expect(
      bookingCouponOf({ ...row, discount_cents: 0, list_cents: 4300 }),
    ).toBeNull();
    expect(
      bookingCouponOf({ ...row, discount_cents: 5000, final_cents: 0 }),
    ).toBeNull();
    expect(
      bookingCouponOf({ ...row, discount_cents: -700, list_cents: 3600 }),
    ).toBeNull();
  });

  test("amounts that are not whole numbers, and a code that is not text", () => {
    expect(bookingCouponOf({ ...row, list_cents: "5000" })).toBeNull();
    expect(bookingCouponOf({ ...row, final_cents: 43.5 })).toBeNull();
    expect(bookingCouponOf({ ...row, discount_cents: null })).toBeNull();
    expect(bookingCouponOf({ ...row, code: null })).toBeNull();
    expect(bookingCouponOf({ ...row, code: "  " })).toBeNull();
  });
});

describe("it never throws, whatever the database does", () => {
  const quiet = () => spyOn(console, "error").mockImplementation(() => {});

  test("the table does not exist (a database without the migration): null, and nothing is logged", async () => {
    const log = quiet();
    try {
      for (const error of [
        {
          code: "42P01",
          message: 'relation "coupon_redemptions" does not exist',
        },
        {
          code: "PGRST205",
          message:
            "Could not find the table 'public.coupon_redemptions' in the schema cache",
        },
        { message: 'relation "public.coupon_redemptions" does not exist' },
      ]) {
        const { db } = fakeAdminDb(tables("confirmed"), {
          answer: () => ({ data: null, error }),
        });
        expect(await readBookingCoupon(BOOKING, { db })).toBeNull();
      }
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

  test("any other database error: null, and logged", async () => {
    const log = quiet();
    try {
      const { db } = fakeAdminDb(tables("confirmed"), {
        answer: () => ({ data: null, error: { message: "permission denied" } }),
      });
      expect(await readBookingCoupon(BOOKING, { db })).toBeNull();
      expect(log).toHaveBeenCalledTimes(1);
    } finally {
      log.mockRestore();
    }
  });

  test("a client that throws, when the query is built or when it is awaited", async () => {
    const log = quiet();
    try {
      const building = {
        from: () => {
          throw new Error("boom");
        },
      } as never;
      expect(await readBookingCoupon(BOOKING, { db: building })).toBeNull();
      const { db } = fakeAdminDb(tables("confirmed"), {
        answer: () => {
          throw new Error("boom");
        },
      });
      expect(await readBookingCoupon(BOOKING, { db })).toBeNull();
    } finally {
      log.mockRestore();
    }
  });

  test("no answer in time: null at the deadline, not a hang that holds up the page's other actions", async () => {
    const log = quiet();
    try {
      const { db } = fakeAdminDb(tables("confirmed"), {
        answer: () => new Promise(() => {}),
      });
      const started = Date.now();
      expect(
        await readBookingCoupon(BOOKING, { db, deadlineMs: 30 }),
      ).toBeNull();
      expect(Date.now() - started).toBeLessThan(1_000);
      expect(BOOKING_COUPON_DEADLINE_MS).toBeLessThanOrEqual(5_000);
    } finally {
      log.mockRestore();
    }
  });

  test("a query that fails after the deadline is not an unhandled rejection", async () => {
    const log = quiet();
    try {
      const { db } = fakeAdminDb(tables("confirmed"), {
        answer: () =>
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error("late")), 60),
          ),
      });
      expect(
        await readBookingCoupon(BOOKING, { db, deadlineMs: 10 }),
      ).toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 100));
    } finally {
      log.mockRestore();
    }
  });

  test("an id that is not a uuid is not even asked", async () => {
    const { db, log } = fakeAdminDb(tables("confirmed"));
    for (const id of ["", "1", "not-a-uuid", "' or 1=1 --"]) {
      expect(await readBookingCoupon(id, { db })).toBeNull();
    }
    expect(log).toEqual([]);
  });
});

describe("what the source says", () => {
  const source = read("app/lib/coupons/booking-coupon-view.ts");

  test("it decides `live` through the one predicate, with no comparison of its own", () => {
    expect(source).toContain("isLiveBookingStatus(");
    expect(source).not.toMatch(/["']cancelled["']/);
  });

  test("it only reads: the one query is `select`, and it names the table plainly", () => {
    expect(source).toMatch(
      /from\(\s*["']coupon_redemptions["']\s*\)\s*\.select\(/,
    );
    expect(source).not.toMatch(/\.(insert|update|upsert|delete|rpc)\s*\(/);
  });
});
