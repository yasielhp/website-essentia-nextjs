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
  fakeBookingsDb,
  type FakeTables,
} from "@/lib/bookings/fake-bookings-db";

/**
 * The two actions of the payment link, with the session check and the database
 * replaced: who may ask (the team, from a valid token; a partner only for her
 * own booking), what they answer, and that a stranger gets `session` and
 * nothing is read or written.
 */

const ID = "11111111-1111-4111-8111-111111111111";
const ME = "77777777-7777-4777-8777-777777777777";
const OTHER_PARTNER = "88888888-8888-4888-8888-888888888888";
const CONTACT = "55555555-5555-4555-8555-555555555555";
const NOW = Date.now();

let role: string | null = "staff";
let tables: FakeTables;

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  guard: { ...(await import("@/lib/auth-guard")) },
};
const saved = process.env.BOOKING_CLAIM_SECRET;

let createPaymentLink: typeof import("./payment-link").createPaymentLink;
let getPaymentLinkState: typeof import("./payment-link").getPaymentLinkState;

beforeAll(async () => {
  process.env.BOOKING_CLAIM_SECRET = "test-action-secret";
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => ({ database: fakeBookingsDb(tables).db }),
  }));
  mock.module("@/lib/auth-guard", () => ({
    ...real.guard,
    requireRole: async (token: unknown) => {
      if (!token || !role) {
        throw new real.guard.AuthError("Authentication required", 401);
      }
      if (!["admin", "staff", "partner"].includes(role)) {
        throw new real.guard.AuthError("Insufficient permissions", 403);
      }
      return { userId: ME, email: null, verifiedEmail: null, role };
    },
  }));
  ({ createPaymentLink, getPaymentLinkState } = await import("./payment-link"));
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/lib/auth-guard", () => real.guard);
  if (saved === undefined) delete process.env.BOOKING_CLAIM_SECRET;
  else process.env.BOOKING_CLAIM_SECRET = saved;
});

const day = (offsetDays: number) =>
  new Date(NOW + offsetDays * 86_400_000).toISOString().slice(0, 10);

beforeEach(() => {
  role = "staff";
  tables = {
    bookings: [
      {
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
        date: day(5),
        time: "10:00",
        contact_id: CONTACT,
        email: "clienta@example.test",
      },
    ],
    service_tiers: [],
    staff_tiers: [],
    contacts: [{ id: CONTACT, email: "clienta@example.test" }],
    service_settings: [],
    booking_events: [],
  };
});

describe("making a link", () => {
  test("the team gets an address and the deadline is written", async () => {
    const answer = await createPaymentLink("token", { bookingId: ID });
    expect(answer).toMatchObject({ ok: true, bookingId: ID, locale: "es" });
    expect(tables.booking_events).toHaveLength(1);
  });

  test("no token, or one that is not the team's, is `session` and writes nothing", async () => {
    expect(await createPaymentLink(null, { bookingId: ID })).toEqual({
      ok: false,
      error: "session",
    });
    role = "client";
    expect(await createPaymentLink("token", { bookingId: ID })).toEqual({
      ok: false,
      error: "session",
    });
    expect(tables.booking_events).toEqual([]);
  });

  test("the input is strict: another key or a bad id is refused", async () => {
    for (const input of [
      {},
      { bookingId: "nope" },
      { bookingId: ID, status: "paid" },
      null,
    ]) {
      expect(await createPaymentLink("token", input)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(tables.booking_events).toEqual([]);
  });

  test("a partner only for a booking of hers", async () => {
    role = "partner";
    tables.bookings[0]!.partner_id = OTHER_PARTNER;
    expect(await createPaymentLink("token", { bookingId: ID })).toEqual({
      ok: false,
      error: "forbidden",
    });
    tables.bookings[0]!.partner_id = ME;
    expect((await createPaymentLink("token", { bookingId: ID })).ok).toBe(true);
  });

  test("a booking that cannot have one says why", async () => {
    tables.bookings[0]!.status = "confirmed";
    expect(await createPaymentLink("token", { bookingId: ID })).toEqual({
      ok: false,
      error: "not_open",
    });
  });
});

describe("the state of a booking's link", () => {
  test("can be made, and not held yet", async () => {
    expect(await getPaymentLinkState("token", { bookingId: ID })).toEqual({
      ok: true,
      canIssue: true,
      problem: null,
      heldUntil: null,
    });
  });

  test("after a link, says until when the hour is held", async () => {
    const made = await createPaymentLink("token", { bookingId: ID });
    const state = await getPaymentLinkState("token", { bookingId: ID });
    expect(state).toMatchObject({ ok: true, canIssue: true, problem: null });
    expect(state.ok && state.heldUntil).toBe(made.ok ? made.expiresAt : null);
  });

  test("for a booking that cannot have one, why not", async () => {
    tables.bookings[0]!.location = "habitacion";
    expect(await getPaymentLinkState("token", { bookingId: ID })).toEqual({
      ok: true,
      canIssue: false,
      problem: "not_centre",
      heldUntil: null,
    });
  });

  test("strict input, the team only, and a partner only her own", async () => {
    expect(await getPaymentLinkState("token", { bookingId: "x" })).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(await getPaymentLinkState(null, { bookingId: ID })).toEqual({
      ok: false,
      error: "session",
    });
    role = "partner";
    tables.bookings[0]!.partner_id = OTHER_PARTNER;
    expect(await getPaymentLinkState("token", { bookingId: ID })).toEqual({
      ok: false,
      error: "forbidden",
    });
  });
});
