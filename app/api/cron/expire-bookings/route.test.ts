import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { NextRequest } from "next/server";

/**
 * The two crons that had no test of their door: without `CRON_SECRET` they do
 * not run, and without the right bearer nobody makes them. What they do once
 * inside is tested with their own functions (`run-expire-unpaid.test.ts`,
 * `calendar-sync.test.ts`).
 */

let expired = 0;
let synced = 0;
let purged = 0;

const real = {
  expire: { ...(await import("@/lib/bookings/run-expire-unpaid")) },
  purge: { ...(await import("@/lib/auth-events-retention")) },
  sync: { ...(await import("@/lib/calendar-sync")) },
};
const before = process.env.CRON_SECRET;

type Handler = (request: NextRequest) => Promise<Response>;
let routes: Record<string, { GET: Handler; POST: Handler }>;

beforeAll(async () => {
  mock.module("@/lib/bookings/run-expire-unpaid", () => ({
    ...real.expire,
    expireUnpaidBookings: async () => {
      expired += 1;
      return { expired: ["b-1"] };
    },
  }));
  mock.module("@/lib/auth-events-retention", () => ({
    ...real.purge,
    purgeOldAuthEvents: async () => {
      purged += 1;
    },
    purgeOldHolds: async () => {},
  }));
  mock.module("@/lib/calendar-sync", () => ({
    ...real.sync,
    syncAllCalendars: async () => {
      synced += 1;
      return { calendars: 0, synced: 0, failed: 0, report: [] };
    },
  }));
  routes = {
    "expire-bookings": await import("./route"),
    "calendar-sync": await import("../calendar-sync/route"),
  };
});

afterAll(() => {
  mock.module("@/lib/bookings/run-expire-unpaid", () => real.expire);
  mock.module("@/lib/auth-events-retention", () => real.purge);
  mock.module("@/lib/calendar-sync", () => real.sync);
  if (before === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = before;
});

beforeEach(() => {
  expired = synced = purged = 0;
  process.env.CRON_SECRET = "cron-secret";
});

const request = (authorization?: string) =>
  new NextRequest("https://shop.example.test/api/cron/x", {
    headers: authorization ? { authorization } : {},
  });

for (const name of ["expire-bookings", "calendar-sync"]) {
  describe(`/api/cron/${name}`, () => {
    for (const method of ["GET", "POST"] as const) {
      test(`${method} without CRON_SECRET configured does nothing`, async () => {
        delete process.env.CRON_SECRET;
        const res = await routes[name]![method](request("Bearer cron-secret"));
        expect(res.status).toBe(503);
        expect(expired + synced + purged).toBe(0);
      });

      test(`${method} without the secret does nothing`, async () => {
        for (const header of [undefined, "Bearer wrong", "cron-secret"]) {
          const res = await routes[name]![method](request(header));
          expect(res.status).toBe(403);
        }
        expect(expired + synced + purged).toBe(0);
      });

      test(`${method} with the secret runs once`, async () => {
        const res = await routes[name]![method](request("Bearer cron-secret"));
        expect(res.status).toBe(200);
        expect(name === "calendar-sync" ? synced : expired).toBe(1);
      });
    }
  });
}
