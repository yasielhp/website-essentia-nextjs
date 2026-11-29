import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { fakeBookingsDb, type FakeTables, type Row } from "./fake-bookings-db";

/**
 * The expiry of unpaid web bookings, run for real with the database replaced:
 * the half hour runs from the last time the payment was opened, so a client
 * at the bank does not lose her hour, and nothing is released when that
 * history cannot be read.
 *
 * Modules are put back afterwards: `mock.module` is process-wide.
 */

const NOW = new Date("2026-12-01T12:00:00Z");
const minutesAgo = (m: number) =>
  new Date(NOW.getTime() - m * 60_000).toISOString();

let tables: FakeTables;
let eventsFail = false;

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  record: { ...(await import("@/lib/booking-events/record")) },
  propagate: { ...(await import("@/lib/calendar-propagate")) },
};
let expireUnpaidBookings: typeof import("./run-expire-unpaid").expireUnpaidBookings;

beforeAll(async () => {
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => ({
      database: fakeBookingsDb(tables, {
        fail: (q) => eventsFail && q.table === "booking_events",
      }).db,
    }),
  }));
  mock.module("@/lib/booking-events/record", () => ({
    ...real.record,
    recordBookingEvent: async () => {},
  }));
  mock.module("@/lib/calendar-propagate", () => ({
    ...real.propagate,
    removeBookingFromCalendars: async () => {},
  }));
  ({ expireUnpaidBookings } = await import("./run-expire-unpaid"));
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/lib/booking-events/record", () => real.record);
  mock.module("@/lib/calendar-propagate", () => real.propagate);
});

const web = (id: string, createdMinutesAgo: number): Row => ({
  id,
  status: "pending",
  payment_status: "pending",
  payment_mode: "full",
  created_by_role: "anonymous",
  created_at: minutesAgo(createdMinutesAgo),
});

beforeEach(() => {
  eventsFail = false;
  tables = {
    bookings: [web("at-the-bank", 40), web("abandoned", 40)],
    service_tiers: [],
    staff_tiers: [],
    contacts: [],
    service_settings: [],
    booking_events: [
      {
        booking_id: "at-the-bank",
        channel: "payment",
        event: "checkout",
        created_at: minutesAgo(10),
      },
      {
        booking_id: "abandoned",
        channel: "payment",
        event: "checkout",
        created_at: minutesAgo(35),
      },
    ],
  };
});

describe("expireUnpaidBookings", () => {
  test("a booking whose payment was opened ten minutes ago keeps its hour; one left at the bank half an hour ago does not", async () => {
    expect(await expireUnpaidBookings(NOW)).toEqual({ expired: ["abandoned"] });
    expect(tables.bookings.map((b) => b.status)).toEqual([
      "pending",
      "cancelled",
    ]);
  });

  test("with no checkout at all, its own age decides", async () => {
    tables.booking_events = [];
    expect((await expireUnpaidBookings(NOW)).expired).toEqual([
      "at-the-bank",
      "abandoned",
    ]);
  });

  test("a history that cannot be read releases nothing this time", async () => {
    eventsFail = true;
    expect(await expireUnpaidBookings(NOW)).toEqual({ expired: [] });
    expect(tables.bookings.every((b) => b.status === "pending")).toBe(true);
  });

  test("a booking the last step made 5 minutes ago keeps its hour though its draft is 40 minutes old and no payment was ever opened", async () => {
    tables.bookings = [web("just-promoted", 40), web("promoted-long-ago", 40)];
    tables.booking_events = [
      {
        booking_id: "just-promoted",
        channel: "system",
        event: "created",
        created_at: minutesAgo(5),
      },
      {
        booking_id: "promoted-long-ago",
        channel: "system",
        event: "created",
        created_at: minutesAgo(35),
      },
    ];
    expect(await expireUnpaidBookings(NOW)).toEqual({
      expired: ["promoted-long-ago"],
    });
    expect(tables.bookings.map((b) => b.status)).toEqual([
      "pending",
      "cancelled",
    ]);
  });

  test("the later of the promotion and the last payment opened decides", async () => {
    tables.bookings = [web("a", 90), web("b", 90)];
    tables.booking_events = [
      // a: promoted 5 minutes ago, payment opened 60 minutes ago.
      {
        booking_id: "a",
        channel: "system",
        event: "created",
        created_at: minutesAgo(5),
      },
      {
        booking_id: "a",
        channel: "payment",
        event: "checkout",
        created_at: minutesAgo(60),
      },
      // b: promoted 60 minutes ago, payment opened 5 minutes ago.
      {
        booking_id: "b",
        channel: "system",
        event: "created",
        created_at: minutesAgo(60),
      },
      {
        booking_id: "b",
        channel: "payment",
        event: "checkout",
        created_at: minutesAgo(5),
      },
    ];
    expect((await expireUnpaidBookings(NOW)).expired).toEqual([]);
  });

  test("only the system's `created` entry counts as a promotion: other entries of the history do not keep a booking alive", async () => {
    tables.bookings = [web("c", 40)];
    tables.booking_events = [
      // A `created` entry in another channel, and another event of the
      // system's, both recent: neither is the booking being made.
      {
        booking_id: "c",
        channel: "email",
        event: "created",
        created_at: minutesAgo(2),
      },
      {
        booking_id: "c",
        channel: "system",
        event: "edited",
        created_at: minutesAgo(2),
      },
      // And one of ANOTHER booking.
      {
        booking_id: "other",
        channel: "system",
        event: "created",
        created_at: minutesAgo(1),
      },
    ];
    expect((await expireUnpaidBookings(NOW)).expired).toEqual(["c"]);
  });
});
