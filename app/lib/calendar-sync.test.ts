import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { argsOf, chainDb, type Query } from "@/lib/campaigns/fake-db";

/**
 * A web booking waiting for the bank (`isAwaitingBankPayment`) never reaches a
 * Google calendar: the two ways a booking is put on one (the push when a
 * booking becomes real, the hourly sync) take only `confirmed` and `paid`
 * bookings, and the third (`updateBookingOnCalendars`) only rewrites events
 * that already exist. Pinned here because the dashboard calendar now leaves
 * those bookings out too (owner's decision, 2026-12-06), and the two must not
 * drift apart. Run for real with the database and Google replaced.
 *
 * Modules are put back afterwards: `mock.module` is process-wide.
 */

let booking: Record<string, unknown>;
let created: string[] = [];
let tokensAsked = 0;

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  google: { ...(await import("@/lib/google-calendar")) },
};
let sync: typeof import("./calendar-sync");

beforeAll(async () => {
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => ({
      database: chainDb((table) => {
        if (table === "bookings") return { data: booking, error: null };
        if (table === "profiles") {
          return { data: [{ id: "staff-1", role: "staff" }], error: null };
        }
        return { data: [], error: null };
      }).db,
    }),
  }));
  mock.module("@/lib/google-calendar", () => ({
    ...real.google,
    getStaffAccessToken: async () => {
      tokensAsked += 1;
      return "token";
    },
    getValidAccessToken: async () => {
      tokensAsked += 1;
      return "token";
    },
    createCalendarEvent: async (
      _t: string,
      _c: string,
      e: { summary: string },
    ) => {
      created.push(e.summary);
      return "event-1";
    },
  }));
  sync = await import("./calendar-sync");
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/lib/google-calendar", () => real.google);
});

beforeEach(() => {
  created = [];
  tokensAsked = 0;
  booking = {
    id: "b-1",
    status: "pending",
    payment_status: "pending",
    payment_mode: "full",
    date: "2099-08-20",
    time: "10:30",
    duration: "60 min",
    service_id: "svc-1",
    staff_id: "staff-1",
    google_event_id: null,
    first_name: "Ana",
    last_name: "García",
    service_title: "Drenaje linfático",
  };
});

describe("a web booking waiting for the bank never reaches a calendar", () => {
  test("the push leaves it alone: no token asked, no event made", async () => {
    await sync.pushBookingToCalendars("b-1");
    expect(created).toEqual([]);
    expect(tokensAsked).toBe(0);
  });

  test("the same booking once paid is pushed (the test above is not vacuous)", async () => {
    booking = { ...booking, status: "confirmed", payment_status: "paid" };
    await sync.pushBookingToCalendars("b-1");
    expect(created.length).toBeGreaterThan(0);
  });

  test("the hourly sync asks only for confirmed and paid bookings", async () => {
    const queries: Query[] = [];
    const made = chainDb((table) => {
      if (table === "profiles") {
        return {
          data: [
            { id: "staff-1", role: "staff", full_name: "Marta" },
            { id: "admin-1", role: "admin", full_name: "Admin" },
          ],
          error: null,
        };
      }
      if (table === "service_configs") {
        return { data: [{ service_id: "svc-1" }], error: null };
      }
      return { data: [], error: null };
    });
    mock.module("@/lib/insforge-admin", () => ({
      ...real.admin,
      getAdminClient: () => ({ database: made.db }),
    }));
    try {
      await sync.syncAllCalendars();
    } finally {
      queries.push(...made.log);
    }
    const bookingReads = queries.filter((q) => q.table === "bookings");
    // The professional's, the administrator's and the service's.
    expect(bookingReads).toHaveLength(3);
    for (const read of bookingReads) {
      expect(argsOf(read.chain, "in")).toEqual([
        "status",
        ["confirmed", "paid"],
      ]);
    }
  });
});
