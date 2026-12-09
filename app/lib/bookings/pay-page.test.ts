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
import { fullPaymentCharge } from "@/lib/payments/amounts";
import { fakeBookingsDb, type FakeTables } from "./fake-bookings-db";
import { payTokenFor } from "./pay-token";

/**
 * What the payment page shows, run for real with the database replaced (an
 * in-memory copy). Pinned: that a token that does not check out is ONE answer
 * whatever the cause, that a booking that holds money, is cancelled or is no
 * longer waiting is told apart, that the total is the number the checkout
 * computes (whole cents, with and without the online discount, prices with
 * cents) and that nothing about the client leaves the loader except her first
 * name and what the checkout body needs, which sits under `checkout`.
 */

const ID = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const TIER = "33333333-3333-4333-8333-333333333333";
const NOW = new Date("2026-12-09T12:00:00Z");
const EXPIRY = new Date("2026-12-10T12:00:00Z");

const EMAIL = "clienta.privada@example.test";
const PHONE = "+34 600 11 22 33";
const LAST = "Apellidoraro";

type Tables = FakeTables & { app_settings: Record<string, unknown>[] };
let tables: Tables;
let failTable: "bookings" | "service_tiers" | null = null;

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
};

let loadPayPage: typeof import("./pay-page").loadPayPage;

const saved = {
  claim: process.env.BOOKING_CLAIM_SECRET,
  oauth: process.env.OAUTH_STATE_SECRET,
  service: process.env.SUPABASE_SERVICE_ROLE_KEY,
};

beforeAll(async () => {
  process.env.BOOKING_CLAIM_SECRET = "test-pay-page-secret";
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => ({
      database: fakeBookingsDb(tables, {
        fail: (query) => failTable !== null && query.table === failTable,
      }).db,
    }),
  }));
  ({ loadPayPage } = await import("./pay-page"));
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  const restore = (name: string, value: string | undefined) => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  };
  restore("BOOKING_CLAIM_SECRET", saved.claim);
  restore("OAUTH_STATE_SECRET", saved.oauth);
  restore("SUPABASE_SERVICE_ROLE_KEY", saved.service);
});

const booking = (over: Record<string, unknown> = {}) => ({
  id: ID,
  service_id: "manual-therapies",
  service_title: "Manual Therapies",
  tier_id: TIER,
  status: "pending",
  payment_status: "pending",
  amount_paid_eur: 0,
  date: "2026-12-12",
  time: "10:00",
  first_name: "Clara",
  last_name: LAST,
  email: EMAIL,
  phone: PHONE,
  created_by_role: "admin",
  location: "centro",
  ...over,
});

const tier = (over: Record<string, unknown> = {}) => ({
  id: TIER,
  service_id: "manual-therapies",
  label: "Espira",
  duration_minutes: 60,
  price_eur: 70,
  price_center_eur: 65,
  ...over,
});

const settings = (percent: number) => ({
  key: "payments",
  value: { fullPaymentDiscountPercent: percent },
});

beforeEach(() => {
  failTable = null;
  process.env.BOOKING_CLAIM_SECRET = "test-pay-page-secret";
  tables = {
    bookings: [booking()],
    service_tiers: [tier()],
    staff_tiers: [],
    contacts: [],
    service_settings: [],
    app_settings: [],
  };
});

const token = (id = ID, expiresAt = EXPIRY) => payTokenFor(id, expiresAt);

describe("a link that does not open the page", () => {
  test("is one answer, whatever the cause", async () => {
    const good = token();
    const forged = `${good.slice(0, -2)}${good.endsWith("AA") ? "BB" : "AA"}`;
    const otherPayload = token(OTHER);
    // A token for the other booking carrying this booking's signature.
    const separator = /[^A-Za-z0-9_-]/.exec(good)![0];
    const mixed = `${otherPayload.split(separator)[0]}${separator}${good.split(separator)[1]}`;
    const expired = token(ID, new Date("2026-12-09T11:00:00Z"));
    const unknownBooking = token(OTHER);
    const cases: unknown[] = [
      undefined,
      null,
      42,
      "",
      "garbage",
      "a~b",
      "x".repeat(500),
      forged,
      mixed,
      expired,
      unknownBooking,
    ];
    for (const attempt of cases) {
      expect(await loadPayPage(attempt, NOW)).toEqual({ state: "invalid" });
    }
  });

  test("a token signed under another secret is the same answer", async () => {
    const good = token();
    process.env.BOOKING_CLAIM_SECRET = "a-different-secret";
    expect(await loadPayPage(good, NOW)).toEqual({ state: "invalid" });
  });

  test("is decided before anything is read: a failing database does not change it", async () => {
    failTable = "bookings";
    // A read that would FAIL is never reached: expired is `invalid`, not
    // `unavailable`, and nothing tells a stranger the database is down.
    const expired = token(ID, new Date("2026-12-09T11:59:59Z"));
    expect(await loadPayPage(expired, NOW)).toEqual({ state: "invalid" });
    expect(await loadPayPage("garbage", NOW)).toEqual({ state: "invalid" });
  });

  test("when the signing secret is missing it says «unavailable», never «invalid»", async () => {
    const good = token();
    const error = spyOn(console, "error").mockImplementation(() => {});
    delete process.env.BOOKING_CLAIM_SECRET;
    delete process.env.OAUTH_STATE_SECRET;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    try {
      expect(await loadPayPage(good, NOW)).toEqual({ state: "unavailable" });
    } finally {
      error.mockRestore();
    }
  });
});

describe("what the booking is", () => {
  test("money held is `paid`, by status or by amount", async () => {
    for (const over of [
      { payment_status: "paid" },
      { payment_status: "deposit_paid" },
      { payment_status: "pending", amount_paid_eur: 20 },
      { status: "confirmed", payment_status: "paid", amount_paid_eur: 70 },
    ]) {
      tables.bookings = [booking(over)];
      expect(await loadPayPage(token(), NOW)).toEqual({ state: "paid" });
    }
  });

  test("a cancelled booking is `closed` even when it held money", async () => {
    for (const over of [
      { status: "cancelled" },
      { status: "cancelled", payment_status: "refunded", amount_paid_eur: 70 },
      { status: "cancelled", payment_status: "paid", amount_paid_eur: 70 },
    ]) {
      tables.bookings = [booking(over)];
      expect(await loadPayPage(token(), NOW)).toEqual({ state: "closed" });
    }
  });

  test("a booking that is not waiting for its payment is `closed`", async () => {
    for (const status of ["draft", "confirmed", "completed", "no_show", null]) {
      tables.bookings = [booking({ status })];
      expect(await loadPayPage(token(), NOW)).toEqual({ state: "closed" });
    }
  });

  test("a booking the link's own rule no longer covers is `closed`: moved off the centre, brought forward past its start, or not made by the team", async () => {
    for (const over of [
      { location: "habitacion" },
      { location: "domicilio" },
      { created_by_role: "client" },
      { created_by_role: null },
      // NOW is 2026-12-09 12:00 UTC; the session was moved to a time already gone.
      { date: "2026-12-09", time: "09:00" },
    ]) {
      tables.bookings = [booking(over)];
      expect(await loadPayPage(token(), NOW)).toEqual({ state: "closed" });
    }
  });

  test("a booking with nothing to price is `closed`", async () => {
    const cases: [Record<string, unknown>, Record<string, unknown>][] = [
      [{ tier_id: null }, {}],
      [{}, { price_eur: null, price_center_eur: null }],
      [{}, { price_eur: 0 }],
      [{ tier_id: "44444444-4444-4444-8444-444444444444" }, {}],
      // A session type of another service than the booking's.
      [{}, { service_id: "facial-therapies" }],
      // No day or hour: there is nothing to show her.
      [{ date: null }, {}],
      [{ time: null }, {}],
    ];
    for (const [bookingOver, tierOver] of cases) {
      tables.bookings = [booking(bookingOver)];
      tables.service_tiers = [tier(tierOver)];
      expect(await loadPayPage(token(), NOW)).toEqual({ state: "closed" });
    }
  });

  test("a read that fails is `unavailable` (the token was good), and logs no data", async () => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    try {
      for (const table of ["bookings", "service_tiers"] as const) {
        failTable = table;
        expect(await loadPayPage(token(), NOW)).toEqual({
          state: "unavailable",
        });
      }
      const logged = JSON.stringify(error.mock.calls);
      for (const secret of [EMAIL, PHONE, LAST, "Clara"]) {
        expect(logged).not.toContain(secret);
      }
    } finally {
      error.mockRestore();
    }
  });
});

describe("a booking she can pay", () => {
  test("carries what the page shows, in her language", async () => {
    const es = await loadPayPage(token(), NOW, "es");
    expect(es).toEqual({
      state: "ready",
      token: token(),
      bookingId: ID,
      treatment: "Terapias manuales",
      sessionType: "Espira",
      minutes: 60,
      dateIso: "2026-12-12",
      time: "10:00",
      listCents: 7000,
      onlineDiscountPercent: 0,
      totalCents: 7000,
      firstName: "Clara",
      locale: "es",
      expiresAt: "2026-12-10T12:00:00.000Z",
      checkout: {
        email: EMAIL,
        name: `Clara ${LAST}`,
        phone: PHONE,
        description: "Terapias manuales",
        date: "2026-12-12",
        time: "10:00",
      },
    });
    const en = await loadPayPage(token(), NOW, "en");
    expect(en.state === "ready" && en.locale).toBe("en");
    expect(en.state === "ready" && en.treatment).toBe("Manual Therapies");
    expect(en.state === "ready" && en.checkout.description).toBe(
      "Manual Therapies",
    );
    // English is the default of the third argument.
    const bare = await loadPayPage(token(), NOW);
    expect(bare.state === "ready" && bare.treatment).toBe("Manual Therapies");
  });

  test("the hour is the Canary wall clock as stored, with seconds dropped", async () => {
    tables.bookings = [booking({ time: "09:05:00" })];
    const ready = await loadPayPage(token(), NOW);
    expect(ready.state === "ready" && ready.time).toBe("09:05");
    tables.bookings = [booking({ time: "9:30" })];
    const early = await loadPayPage(token(), NOW);
    expect(early.state === "ready" && early.time).toBe("09:30");
  });

  test("a session type with no label or length says so", async () => {
    tables.service_tiers = [tier({ label: "  ", duration_minutes: null })];
    const ready = await loadPayPage(token(), NOW);
    expect(ready.state === "ready" && ready.sessionType).toBeNull();
    expect(ready.state === "ready" && ready.minutes).toBeNull();
  });

  test("a booking with no phone sends none, and the name is what there is", async () => {
    tables.bookings = [booking({ phone: null, last_name: null })];
    const ready = await loadPayPage(token(), NOW);
    expect(ready.state === "ready" && ready.checkout.phone).toBeNull();
    expect(ready.state === "ready" && ready.checkout.name).toBe("Clara");
  });

  test("the web price, else the centre's, is the list price", async () => {
    tables.service_tiers = [tier({ price_eur: null, price_center_eur: 65 })];
    const ready = await loadPayPage(token(), NOW);
    expect(ready.state === "ready" && ready.listCents).toBe(6500);
  });

  test("prices with cents come out in whole cents with no float noise", async () => {
    for (const [eur, cents] of [
      [63.35, 6335],
      [19.99, 1999],
      [4.35, 435],
      [1.1, 110],
      [70.1, 7010],
    ] as const) {
      tables.service_tiers = [tier({ price_eur: eur })];
      const ready = await loadPayPage(token(), NOW);
      expect(ready.state === "ready" && ready.listCents).toBe(cents);
      expect(ready.state === "ready" && ready.totalCents).toBe(cents);
    }
  });

  test("the online discount is applied as the checkout applies it", async () => {
    tables.app_settings = [settings(10)];
    tables.service_tiers = [tier({ price_eur: 65.5 })];
    const ready = await loadPayPage(token(), NOW);
    expect(ready).toMatchObject({
      state: "ready",
      listCents: 6550,
      onlineDiscountPercent: 10,
      totalCents: 5895,
    });

    tables.app_settings = [settings(15)];
    tables.service_tiers = [tier({ price_eur: 19.99 })];
    const cents = await loadPayPage(token(), NOW);
    expect(cents).toMatchObject({
      listCents: 1999,
      onlineDiscountPercent: 15,
      totalCents: 1699,
    });
  });

  test("the total is the number the checkout route computes, for every price and percent", async () => {
    // The route's own expression: `Math.round(chargeEur * 100)` of
    // `fullPaymentCharge(Number(price), settings)`.
    for (const eur of [20, 35.5, 63.35, 65.5, 70, 70.1, 99.99, 145.45, 165]) {
      for (const percent of [0, 5, 10, 12, 15, 33, 50]) {
        tables.app_settings = [settings(percent)];
        tables.service_tiers = [tier({ price_eur: eur })];
        const ready = await loadPayPage(token(), NOW);
        const routeCents = Math.round(
          fullPaymentCharge(Number(eur), {
            fullPaymentDiscountPercent: percent,
          }).chargeEur * 100,
        );
        expect(ready.state === "ready" && ready.totalCents).toBe(routeCents);
      }
    }
  });

  test("settings that cannot be read mean no discount, as at the checkout", async () => {
    tables.app_settings = [{ key: "payments", value: { nope: true } }];
    const ready = await loadPayPage(token(), NOW);
    expect(ready).toMatchObject({
      onlineDiscountPercent: 0,
      listCents: 7000,
      totalCents: 7000,
    });
  });
});

describe("what leaves the loader", () => {
  test("nothing about the client but her first name and `checkout`", async () => {
    const ready = await loadPayPage(token(), NOW, "es");
    expect(ready.state).toBe("ready");
    if (ready.state !== "ready") return;

    expect(Object.keys(ready).sort()).toEqual(
      [
        "bookingId",
        "checkout",
        "dateIso",
        "expiresAt",
        "firstName",
        "listCents",
        "locale",
        "minutes",
        "onlineDiscountPercent",
        "sessionType",
        "state",
        "time",
        "token",
        "totalCents",
        "treatment",
      ].sort(),
    );

    const { checkout, ...outside } = ready;
    void checkout;
    const text = JSON.stringify(outside);
    for (const secret of [EMAIL, PHONE, LAST, "600 11 22 33"]) {
      expect(text).not.toContain(secret);
    }
    // And it is plain JSON: the page hands it to a client component.
    expect(JSON.parse(JSON.stringify(ready))).toEqual(ready);
  });

  test("the other states carry nothing at all", async () => {
    tables.bookings = [booking({ payment_status: "paid" })];
    expect(await loadPayPage(token(), NOW)).toEqual({ state: "paid" });
    tables.bookings = [booking({ status: "cancelled" })];
    expect(await loadPayPage(token(), NOW)).toEqual({ state: "closed" });
    expect(await loadPayPage("nope", NOW)).toEqual({ state: "invalid" });
  });

  test("it only reads: the booking is exactly as it was", async () => {
    const before = JSON.stringify(tables);
    await loadPayPage(token(), NOW);
    await loadPayPage("nope", NOW);
    expect(JSON.stringify(tables)).toBe(before);
  });
});
