import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fakeCouponDb } from "./fake-coupon-db";
import { isLiveBookingStatus } from "./live-use";
import { judgeCoupon } from "./validate";

/**
 * "A use counts while its booking is not cancelled" is said in three places
 * that cannot import each other (SQL, the judge, the dashboard's reads), so
 * this pins them together: by their TEXT, so changing one fails here until the
 * others follow, and by what the judge ANSWERS for every status.
 *
 *  - the lock, `reserve_coupon`, in the migration: `b.status <> 'cancelled'`
 *    in BOTH of its counts (the coupon's total and the client's own);
 *  - the judge, `validate.ts`: `booking?.status !== "cancelled"`. It is not
 *    edited to import `live-use.ts` (it was reviewed apart), so its line is
 *    pinned here instead;
 *  - the dashboard, `read.ts`: through `isLiveBookingStatus`, with no
 *    comparison of its own. `read.test.ts` also holds its numbers to the
 *    judge's.
 */

const ROOT = join(import.meta.dir, "..", "..", "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

const STATUSES = [
  "draft",
  "pending",
  "confirmed",
  "completed",
  "no_show",
  "cancelled",
  "some status nobody wrote yet",
  null,
  undefined,
];

describe("the predicate", () => {
  test("every status counts but cancelled, and one nobody can see counts too", () => {
    for (const status of STATUSES) {
      expect({ status, live: isLiveBookingStatus(status) }).toEqual({
        status,
        live: status !== "cancelled",
      });
    }
  });
});

describe("the three places that say it", () => {
  test("SQL: both counts of reserve_coupon leave out the cancelled bookings", () => {
    const migration = read("insforge/migrations/20261128_coupons.sql");
    const body = migration.slice(
      migration.indexOf("CREATE OR REPLACE FUNCTION reserve_coupon"),
    );
    const counts = body.match(/SELECT count\(\*\)[\s\S]*?;/g) ?? [];
    // The total of the coupon, and the client's own.
    expect(counts).toHaveLength(2);
    for (const count of counts) {
      expect(count).toContain("JOIN bookings b ON b.id = r.booking_id");
      expect(count).toContain("b.status <> 'cancelled'");
    }
    // And the caller's own booking is left out of both: it is not another use.
    for (const count of counts) {
      expect(count).toContain("r.booking_id <> p_booking_id");
    }
  });

  test("the judge: validate.ts keeps a use unless its booking's status is cancelled", () => {
    const source = read("app/lib/coupons/validate.ts");
    expect(source).toContain('booking?.status !== "cancelled"');
    // Said once there: a second, different comparison would be a second rule.
    expect(source.match(/"cancelled"/g)).toHaveLength(1);
  });

  test("the dashboard: read.ts goes through the shared predicate and has no comparison of its own", () => {
    const source = read("app/lib/coupons/read.ts");
    expect(source).toMatch(
      /import \{ isLiveBookingStatus \} from "\.\/live-use";/,
    );
    expect(source).toContain("isLiveBookingStatus(");
    expect(source).not.toMatch(/["']cancelled["']/);
    // Nor does the writer.
    expect(read("app/lib/coupons/save.ts")).not.toMatch(
      /[!=]==?\s*["']cancelled["']/,
    );
  });

  test("the judge answers the way the predicate does, for every status", async () => {
    const NOW = new Date("2026-12-01T10:00:00Z");
    for (const status of STATUSES) {
      const bookings =
        status === undefined
          ? []
          : [{ id: "b-1", status: status as string | null }];
      const db = fakeCouponDb({
        coupons: [
          {
            id: "c-1",
            code: "WELCOME10",
            name: "Welcome",
            discount_type: "percent",
            discount_value: 10,
            service_ids: [],
            tier_ids: [],
            starts_at: null,
            ends_at: null,
            max_redemptions: 1,
            max_per_client: 1,
            eligibility: { kind: "everyone" },
            active: true,
          },
        ],
        coupon_redemptions: [
          {
            id: "r-1",
            coupon_id: "c-1",
            booking_id: "b-1",
            email: "ana@x.com",
          },
        ],
        bookings,
      }).db;
      const verdict = await judgeCoupon(
        {
          code: "WELCOME10",
          serviceId: "manual-therapies",
          tierId: "11111111-1111-4111-8111-111111111111",
          listCents: 7_000,
          onlineDiscountPercent: 0,
          email: "someone-else@x.com",
          now: NOW,
        },
        { db },
      );
      // One use allowed, one taken: "exhausted" exactly when that use is live.
      const exhausted = !verdict.ok && verdict.reason === "exhausted";
      expect({ status, exhausted }).toEqual({
        status,
        exhausted: isLiveBookingStatus(status),
      });
    }
  });
});
