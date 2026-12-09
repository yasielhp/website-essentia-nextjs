import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { fakeBookingsDb, type FakeTables } from "./fake-bookings-db";

/**
 * Making a payment link, run for real with the database replaced. What is
 * pinned: who may (a partner only her own booking), which bookings (the rules
 * of `payment-link.ts`, through the real function), that the DEADLINE is
 * written to the history before a link is given, that a link whose deadline
 * cannot be written does not exist, and that what comes back is an address in
 * the client's language that the token verifies for exactly that booking.
 */

const ID = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const CONTACT = "55555555-5555-4555-8555-555555555555";
const STAFF = "77777777-7777-4777-8777-777777777777";
const PARTNER = "88888888-8888-4888-8888-888888888888";
const NOW = new Date("2026-12-09T12:00:00Z");

let tables: FakeTables;
let failEvents = false;
/** When true, the expiry cron releases the booking the moment the link's entry is written. */
let cronReleasesOnInsert = false;

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
};

let issue: typeof import("./issue-payment-link").issuePaymentLinkCore;
let verify: typeof import("./pay-token").verifyPayToken;

const saved = {
  claim: process.env.BOOKING_CLAIM_SECRET,
  app: process.env.NEXT_PUBLIC_APP_URL,
};

beforeAll(async () => {
  process.env.BOOKING_CLAIM_SECRET = "test-issue-secret";
  process.env.NEXT_PUBLIC_APP_URL = "https://app.example.test";
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => ({
      database: fakeBookingsDb(tables, {
        fail: (query) => {
          if (
            cronReleasesOnInsert &&
            query.table === "booking_events" &&
            query.kind === "insert"
          ) {
            for (const row of tables.bookings) row.status = "cancelled";
          }
          return (
            failEvents &&
            query.table === "booking_events" &&
            query.kind === "insert"
          );
        },
      }).db,
    }),
  }));
  ({ issuePaymentLinkCore: issue } = await import("./issue-payment-link"));
  ({ verifyPayToken: verify } = await import("./pay-token"));
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  if (saved.claim === undefined) delete process.env.BOOKING_CLAIM_SECRET;
  else process.env.BOOKING_CLAIM_SECRET = saved.claim;
  if (saved.app === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
  else process.env.NEXT_PUBLIC_APP_URL = saved.app;
});

const booking = (over: Record<string, unknown> = {}) => ({
  id: ID,
  status: "pending",
  payment_status: "pending",
  payment_mode: "none",
  amount_paid_eur: 0,
  created_by_role: "staff",
  partner_id: null,
  staff_id: null,
  location: "centro",
  tier_id: "t-1",
  date: "2026-12-12",
  time: "10:00",
  contact_id: CONTACT,
  email: "clienta@example.test",
  ...over,
});

beforeEach(() => {
  failEvents = false;
  cronReleasesOnInsert = false;
  tables = {
    bookings: [booking()],
    service_tiers: [],
    staff_tiers: [],
    contacts: [
      { id: CONTACT, email: "clienta@example.test", preferred_language: "es" },
    ],
    service_settings: [],
    booking_events: [],
  };
});

const staff = { userId: STAFF, role: "staff" as const };

describe("making a link", () => {
  test("writes the deadline first, then gives an address that verifies for that booking", async () => {
    const reply = await issue(staff, ID, NOW);
    expect(reply.ok).toBe(true);
    if (!reply.ok) return;
    const expiry = new Date("2026-12-10T12:00:00.000Z");
    expect(reply.expiresAt).toBe(expiry.toISOString());
    expect(reply.locale).toBe("es");
    expect(
      reply.url.startsWith("https://app.example.test/es/reserva/pagar/"),
    ).toBe(true);
    const token = decodeURIComponent(reply.url.split("/").pop()!);
    expect(verify(token, NOW)).toEqual({ bookingId: ID, expiresAt: expiry });
    // The history says who, when until and what.
    const entry = tables.booking_events![0]!;
    expect(entry).toMatchObject({
      booking_id: ID,
      channel: "payment",
      event: "payment_link",
      actor_id: STAFF,
      actor_role: "staff",
      status: "done",
    });
    expect(entry.payload).toEqual({ expiresAt: expiry.toISOString() });
    expect(String(entry.summary)).toContain("Enlace de pago");
    // The booking itself is not touched.
    expect(tables.bookings[0]).toMatchObject(booking());
  });

  test("a client who reads English gets the English address", async () => {
    tables.contacts[0]!.preferred_language = "en";
    const reply = await issue(staff, ID, NOW);
    expect(reply.ok && reply.locale).toBe("en");
    expect(reply.ok && reply.url).toContain(
      "https://app.example.test/booking/pay/",
    );
  });

  test("never lasts past the start of the session", async () => {
    tables.bookings[0]!.date = "2026-12-09";
    tables.bookings[0]!.time = "15:00";
    const reply = await issue(staff, ID, NOW);
    expect(reply.ok && reply.expiresAt).toBe("2026-12-09T15:00:00.000Z");
  });

  test("another link extends the hold and leaves the first one in the history", async () => {
    await issue(staff, ID, NOW);
    const later = new Date(NOW.getTime() + 3_600_000);
    await issue(staff, ID, later);
    expect(tables.booking_events).toHaveLength(2);
  });

  test("a deadline that cannot be written means no link", async () => {
    failEvents = true;
    expect(await issue(staff, ID, NOW)).toEqual({ ok: false, error: "failed" });
  });
});

describe("who and what", () => {
  test("a partner only for her own booking", async () => {
    const partner = { userId: PARTNER, role: "partner" as const };
    expect(await issue(partner, ID, NOW)).toEqual({
      ok: false,
      error: "forbidden",
    });
    tables.bookings[0]!.partner_id = PARTNER;
    expect((await issue(partner, ID, NOW)).ok).toBe(true);
  });

  test("a booking that is not there, or an id that is not one", async () => {
    expect(await issue(staff, OTHER, NOW)).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await issue(staff, "nope", NOW)).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(tables.booking_events).toEqual([]);
  });

  test("a booking the rules refuse says why and writes nothing", async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ status: "confirmed" }, "not_open"],
      [{ payment_status: "paid" }, "already_paid"],
      [{ created_by_role: "client" }, "not_desk"],
      [{ location: "habitacion" }, "not_centre"],
      [{ tier_id: null }, "no_tier"],
      [{ date: "2026-12-01" }, "past"],
    ];
    for (const [over, error] of cases) {
      tables.bookings = [booking(over)];
      expect(await issue(staff, ID, NOW)).toEqual({
        ok: false,
        error,
      } as never);
    }
    expect(tables.booking_events).toEqual([]);
  });
});

describe("a race with the expiry cron", () => {
  test("a booking the cron released while the link was being made gets no link: it is read again after the entry is written", async () => {
    cronReleasesOnInsert = true;
    expect(await issue(staff, ID, NOW)).toEqual({
      ok: false,
      error: "not_open",
    });
  });
});
