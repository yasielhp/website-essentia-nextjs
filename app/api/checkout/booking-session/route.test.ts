import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { CLAIM_COOKIE, claimFor } from "@/lib/bookings/draft-claim";
import { payTokenFor } from "@/lib/bookings/pay-token";
import { getAppUrl } from "@/lib/env";
import { resumeTokenFor } from "@/lib/bookings/resume-token";
import type { FakeDbClient, Step } from "@/lib/campaigns/fake-db";
import {
  fakeAdminDb,
  type Answer,
  type Kind,
  type Row,
  type Tables,
} from "@/lib/coupons/fake-coupon-admin-db";
import {
  releaseCouponUseStub,
  reserveCouponStub,
  type ReserveCouponAnswer,
  type ReserveCouponArgs,
} from "@/lib/coupons/fake-reserve-coupon";

/**
 * The real checkout route, with the database replaced and the real Redsys
 * provider on the public test key. Since 2026-11-24 a booking made on the
 * website is paid in full: whatever a page still open on the old form asks for,
 * the bank is sent the whole price and the booking is written as `full`.
 *
 * Two databases stand in, because the checkout must work on both sides of the
 * coupons migration (applied to the live one on 2026-11-28; a rolled-back or
 * another database may lack it):
 *  - the first half of this file runs on a database WITHOUT `bookings.coupon_id`
 *    (it answers `42703`, exactly as the live one did before the migration: a
 *    plain object, read on 2026-11-28), which is how the code behaves on a
 *    database that lacks it. Those tests are the ones that existed before
 *    coupons and they are unchanged: nothing about them moves;
 *  - the second half runs on a stateful one WITH the column, the coupons, their
 *    uses and a stand-in for `reserve_coupon` (the SQL of the committed
 *    migration), with the real judge.
 * What neither can show is what only a write on the real database does (the
 * conditional update's rows, the lock on the last use): see the apply guide,
 * `docs/plans/2026-11-28-coupons-apply.md`, step G.
 */

/** Where the route builds its return addresses from. */
const APP = getAppUrl();

// The claim cookie is signed with a server secret; the tests have no keys.
process.env.BOOKING_CLAIM_SECRET ??= "test-booking-claim-secret";

const ID = "bbbbbbbb-0000-4000-8000-000000000001";
/** Two session types of one service: Lume, 165 €, and Espira, 70 €. */
const LUME = "11111111-1111-4111-8111-111111111111";
const ESPIRA = "22222222-2222-4222-8222-222222222222";
const BOOKING = {
  id: ID,
  service_id: "manual-therapies",
  tier_id: "t-1" as string | null,
  status: "pending",
  payment_status: "pending",
  amount_paid_eur: 0,
  stripe_session_id: null as string | null,
  /** A web booking, unless a test says otherwise. */
  created_by_role: "client" as string | null,
  location: "centro" as string | null,
  date: "2030-01-15" as string | null,
  time: "10:00" as string | null,
};
let booking: typeof BOOKING = { ...BOOKING };
/** When true, the conditional write matches nothing: paid in between. */
let writeRefused = false;
const TIERS: Record<string, Record<string, unknown>> = {
  "t-1": {
    service_id: "manual-therapies",
    price_eur: 130,
    price_center_eur: 140,
  },
  [LUME]: {
    service_id: "manual-therapies",
    price_eur: 165,
    price_center_eur: 165,
  },
  [ESPIRA]: {
    service_id: "manual-therapies",
    price_eur: 70,
    price_center_eur: 70,
  },
  // Prices with cents, which no whole-euro price shows a rounding slip on.
  "t-1999": {
    service_id: "manual-therapies",
    price_eur: 19.99,
    price_center_eur: 25,
  },
  "t-7010": {
    service_id: "manual-therapies",
    price_eur: 70.1,
    price_center_eur: 80,
  },
};
/** The session types the route asked for, by id. */
let tiersAsked: unknown[] = [];

/** The live `payments` row: the deposit percent of before is still in it. */
let storedSettings: unknown = {
  depositPercent: 50,
  fullPaymentDiscountPercent: 0,
};
let bookingUpdates: Record<string, unknown>[] = [];
/** Rows inserted into `booking_events` (the order written to the history). */
let inserts: Record<string, unknown>[] = [];
/** When set, the `app_settings` read is refused by the database. */
let settingsRefused = false;

/** Every chain the first database was asked, to see what each query names. */
let legacyChains: { table: string; steps: unknown[][] }[] = [];

/** What the live database answers today to a select of `bookings.coupon_id`. */
const NO_COLUMN = {
  code: "42703",
  details: null,
  hint: null,
  message: "column bookings.coupon_id does not exist",
};

/** A query chain that answers `result` however it is built, and records an UPDATE. */
function chain(table: string): unknown {
  let patch: Record<string, unknown> | null = null;
  let id: unknown = null;
  const steps: unknown[][] = [];
  legacyChains.push({ table, steps });
  const result = () => {
    if (patch) {
      if (table === "bookings") bookingUpdates.push(patch);
      return { data: writeRefused ? [] : [{ id: ID }], error: null };
    }
    // The database has no coupons yet: the one read that names the column
    // fails the way the live database fails it.
    if (
      table === "bookings" &&
      steps.some(
        (step) => step[0] === "select" && String(step[1]).includes("coupon_id"),
      )
    ) {
      return { data: null, error: NO_COLUMN };
    }
    if (table === "bookings") return { data: booking, error: null };
    if (table === "service_tiers") {
      tiersAsked.push(id);
      return { data: TIERS[String(id)] ?? null, error: null };
    }
    if (table === "app_settings") {
      return settingsRefused
        ? { data: null, error: { message: "permission denied" } }
        : { data: { value: storedSettings }, error: null };
    }
    return { data: null, error: null };
  };
  const proxy: unknown = new Proxy(() => {}, {
    get(_t, prop) {
      if (prop === "then") {
        return (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) =>
          Promise.resolve(result()).then(ok, bad);
      }
      if (prop === "update") {
        return (p: Record<string, unknown>) => {
          steps.push(["update", p]);
          patch = p;
          return proxy;
        };
      }
      if (prop === "eq") {
        return (column: string, value: unknown) => {
          steps.push(["eq", column, value]);
          if (column === "id") id = value;
          return proxy;
        };
      }
      if (prop === "insert") {
        return (rows: Record<string, unknown>[]) => {
          steps.push(["insert", rows]);
          if (table === "booking_events") inserts.push(...rows);
          return proxy;
        };
      }
      return (...args: unknown[]) => {
        steps.push([String(prop), ...args]);
        return proxy;
      };
    },
    apply: () => proxy,
  });
  return proxy;
}

/** The second database, while a test of the coupons runs; null otherwise. */
let withCouponsDb: FakeDbClient | null = null;

const fakeAdmin = {
  getAdminClient: () => ({
    database: withCouponsDb ?? { from: (table: string) => chain(table) },
  }),
};

const real = { admin: { ...(await import("@/lib/insforge-admin")) } };
const ENV = {
  REDSYS_MERCHANT_CODE: process.env.REDSYS_MERCHANT_CODE,
  REDSYS_SECRET_KEY: process.env.REDSYS_SECRET_KEY,
  REDSYS_ENVIRONMENT: process.env.REDSYS_ENVIRONMENT,
};

let POST: (r: NextRequest) => Promise<Response>;

beforeAll(async () => {
  process.env.REDSYS_MERCHANT_CODE = "999008881";
  // Redsys' published key for its test environment, not a secret.
  process.env.REDSYS_SECRET_KEY = "sq7HjrUOBfKmC576ILgskD5srU870gJ7";
  process.env.REDSYS_ENVIRONMENT = "test";
  mock.module("@/lib/insforge-admin", () => fakeAdmin);
  ({ POST } = await import("./route"));
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  for (const [key, value] of Object.entries(ENV)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

beforeEach(() => {
  storedSettings = { depositPercent: 50, fullPaymentDiscountPercent: 0 };
  bookingUpdates = [];
  settingsRefused = false;
  booking = { ...BOOKING };
  writeRefused = false;
  inserts = [];
  tiersAsked = [];
  legacyChains = [];
  withCouponsDb = null;
});

/** This browser's claim on the booking, as the public form's server action set it. */
const claimed = (bookingId = ID) => ({
  cookie: `${CLAIM_COOKIE}=${claimFor(bookingId)}`,
});

async function checkout(
  body: Record<string, unknown>,
  headers: Record<string, string> = claimed(),
) {
  const res = await POST(
    new NextRequest("https://app.example.test/api/checkout/booking-session", {
      method: "POST",
      headers,
      body: JSON.stringify({ bookingId: ID, tierId: "t-1", ...body }),
    }),
  );
  const json = (await res.json()) as {
    Ds_MerchantParameters?: string;
    orderId?: string;
    code?: string;
    reason?: string;
  };
  const sent = json.Ds_MerchantParameters
    ? (JSON.parse(
        Buffer.from(json.Ds_MerchantParameters, "base64").toString("utf8"),
      ) as Record<string, string>)
    : null;
  return {
    status: res.status,
    sent,
    orderId: json.orderId ?? null,
    code: json.code ?? null,
    reason: json.reason ?? null,
  };
}

describe("POST /api/checkout/booking-session", () => {
  test("charges the whole online price and writes the booking as paid in full", async () => {
    const { status, sent } = await checkout({ paymentMode: "full" });
    expect(status).toBe(200);
    expect(sent?.DS_MERCHANT_AMOUNT).toBe("13000");
    expect(bookingUpdates).toHaveLength(1);
    expect(bookingUpdates[0]).toMatchObject({
      payment_mode: "full",
      price_eur: 130,
    });
  });

  test("a stale form asking for a deposit is charged the whole price, never a part", async () => {
    const { status, sent } = await checkout({ paymentMode: "deposit" });
    expect(status).toBe(200);
    expect(sent?.DS_MERCHANT_AMOUNT).toBe("13000");
    expect(bookingUpdates[0]).toMatchObject({
      payment_mode: "full",
      price_eur: 130,
    });
  });

  test("a request that says nothing of the mode is charged the whole price too", async () => {
    const { sent } = await checkout({});
    expect(sent?.DS_MERCHANT_AMOUNT).toBe("13000");
    expect(bookingUpdates[0]?.payment_mode).toBe("full");
  });

  test("settings that cannot be read give no discount: the whole price, never 5 % off", async () => {
    settingsRefused = true;
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const { sent } = await checkout({});
    quiet.mockRestore();
    expect(sent?.DS_MERCHANT_AMOUNT).toBe("13000");
    expect(bookingUpdates[0]).toMatchObject({ price_eur: 130 });
  });

  test("a malformed settings row gives no discount either", async () => {
    storedSettings = { fullPaymentDiscountPercent: "cinco" };
    const { sent } = await checkout({});
    expect(sent?.DS_MERCHANT_AMOUNT).toBe("13000");
  });

  test("the online discount of the settings applies to the whole price", async () => {
    storedSettings = { depositPercent: 50, fullPaymentDiscountPercent: 10 };
    const { sent } = await checkout({ paymentMode: "deposit" });
    expect(sent?.DS_MERCHANT_AMOUNT).toBe("11700");
    expect(bookingUpdates[0]).toMatchObject({
      payment_mode: "full",
      price_eur: 117,
    });
  });
});

describe("never charged twice", () => {
  for (const [label, state] of [
    ["paid", { payment_status: "paid", amount_paid_eur: 130 }],
    [
      "part paid before deposits ended",
      { payment_status: "deposit_paid", amount_paid_eur: 65 },
    ],
    ["refunded", { payment_status: "refunded", amount_paid_eur: 130 }],
    [
      "holding money under any state",
      { payment_status: "pending", amount_paid_eur: 10 },
    ],
  ] as const) {
    test(`a booking ${label} opens no checkout, says so, and keeps its order`, async () => {
      booking = { ...booking, ...state, stripe_session_id: "790098209516" };
      const res = await POST(
        new NextRequest(
          "https://app.example.test/api/checkout/booking-session",
          {
            method: "POST",
            headers: claimed(),
            body: JSON.stringify({ bookingId: ID, tierId: "t-1" }),
          },
        ),
      );
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: "already_paid" });
      expect(bookingUpdates).toEqual([]);
      expect(inserts).toEqual([]);
    });
  }

  test("every checkout opens a new order and writes it to the history", async () => {
    booking = { ...booking, stripe_session_id: "790098209516" };
    const { status, orderId } = await checkout({});
    expect(status).toBe(200);
    expect(orderId).not.toBe("790098209516");
    expect(bookingUpdates[0]?.stripe_session_id).toBe(orderId);
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({
      booking_id: ID,
      channel: "payment",
      event: "checkout",
      provider_id: orderId,
    });
  });

  test("paid between the read and the write: refused, and the client is not sent to the bank", async () => {
    writeRefused = true;
    const { status } = await checkout({});
    expect(status).toBe(409);
    expect(inserts).toEqual([]);
  });
});

describe("the price is the booking's, and the checkout is the form's own", () => {
  test("a booking for Lume (165 €) cannot be paid as Espira (70 €): the body's session type is not read", async () => {
    booking = { ...booking, tier_id: LUME };
    const { status, sent } = await checkout({ tierId: ESPIRA });
    expect(status).toBe(200);
    expect(sent?.DS_MERCHANT_AMOUNT).toBe("16500");
    expect(tiersAsked).toEqual([LUME]);
    expect(bookingUpdates[0]).toMatchObject({ price_eur: 165 });
  });

  test("a booking taken at the desk (confirmed, at the suite price) cannot be lowered to the web price by its id", async () => {
    booking = { ...booking, status: "confirmed", tier_id: LUME };
    const { status, code } = await checkout({ tierId: ESPIRA });
    expect(status).toBe(409);
    expect(code).toBe("not_open");
    expect(bookingUpdates).toEqual([]);
    expect(inserts).toEqual([]);
  });

  test("a draft (its confirmation failed or never happened) opens no checkout", async () => {
    booking = { ...booking, status: "draft" };
    const { status, code } = await checkout({});
    expect(status).toBe(409);
    expect(code).toBe("not_open");
    expect(bookingUpdates).toEqual([]);
  });

  test("a booking with no session type opens none either", async () => {
    booking = { ...booking, tier_id: null };
    const { status } = await checkout({ tierId: ESPIRA });
    expect(status).toBe(404);
    expect(bookingUpdates).toEqual([]);
  });

  test("a browser that did not write the booking cannot open its payment", async () => {
    for (const headers of [
      {},
      { cookie: `${CLAIM_COOKIE}=${ID}.forged` },
      claimed("bbbbbbbb-0000-4000-8000-000000000002"),
    ]) {
      const { status, code } = await checkout({}, headers);
      expect(status).toBe(403);
      expect(code).toBe("not_yours");
    }
    expect(bookingUpdates).toEqual([]);
  });

  test("an id that is not one is refused before anything is read", async () => {
    const { status } = await checkout({ bookingId: "b-1" });
    expect(status).toBe(400);
  });
});

describe("a payment link", () => {
  /** The link the team sends: 24 hours, signed for this booking. */
  const link = (id = ID, hours = 24) =>
    payTokenFor(id, new Date(Date.now() + hours * 3_600_000));
  /** Who opens it is not the browser that wrote the booking: no cookie at all. */
  const noCookie = {};
  /** A link is only ever made for a booking the team made, at the centre. */
  const DESK = { ...BOOKING, created_by_role: "admin" };
  beforeEach(() => {
    booking = { ...DESK };
  });

  test("opens the payment of the booking it names, at the total its page showed", async () => {
    const { status, sent } = await checkout(
      { payToken: link(), expectedChargeCents: 13_000 },
      noCookie,
    );
    expect(status).toBe(200);
    expect(sent?.DS_MERCHANT_AMOUNT).toBe("13000");
    expect(bookingUpdates).toHaveLength(1);
    // The booking keeps the centre's price until the money arrives: a client
    // who leaves the bank and pays at the counter pays that price. The webhook
    // writes the charged price from the history entry below.
    expect(bookingUpdates[0]).not.toHaveProperty("price_eur");
    expect(bookingUpdates[0]).not.toHaveProperty("payment_mode");
    expect(bookingUpdates[0]).toHaveProperty("stripe_session_id");
    expect(inserts).toHaveLength(1);
  });

  test("the link's own rule is asked again at the moment of paying: moved off the centre, brought forward past its start, or not a desk booking, it opens nothing", async () => {
    for (const changed of [
      { location: "habitacion" },
      { location: "domicilio" },
      { date: "2020-01-15" },
      { created_by_role: "client" },
      { tier_id: null },
    ]) {
      booking = { ...DESK, ...changed };
      bookingUpdates = [];
      inserts = [];
      expect(
        await checkout(
          { payToken: link(), expectedChargeCents: 13_000 },
          noCookie,
        ),
      ).toMatchObject({ status: 409, code: "not_open" });
      expect(bookingUpdates).toEqual([]);
      expect(inserts).toEqual([]);
    }
  });

  test("a link is not a claim: nothing is set on the browser, so it cannot release or discount the booking", async () => {
    const res = await POST(
      new NextRequest("https://app.example.test/api/checkout/booking-session", {
        method: "POST",
        body: JSON.stringify({
          bookingId: ID,
          payToken: link(),
          expectedChargeCents: 13_000,
        }),
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  test("with a link the total shown is REQUIRED: without it nothing opens", async () => {
    for (const body of [
      { payToken: link() },
      { payToken: link(), expectedChargeCents: 0 },
      { payToken: link(), expectedChargeCents: "13000" },
    ]) {
      const { status, code } = await checkout(body, noCookie);
      expect(status).toBe(400);
      expect(code).toBe("invalid_request");
    }
    expect(bookingUpdates).toEqual([]);
    expect(inserts).toEqual([]);
  });

  test("a total that is not the one the server computes opens nothing", async () => {
    const { status, code } = await checkout(
      { payToken: link(), expectedChargeCents: 12_000 },
      noCookie,
    );
    expect(status).toBe(409);
    expect(code).toBe("changed");
    expect(bookingUpdates).toEqual([]);
    expect(inserts).toEqual([]);
  });

  test("a link of another booking, an expired one, a forged one and the other signed things are all `not_yours`", async () => {
    const other = "bbbbbbbb-0000-4000-8000-000000000002";
    for (const payToken of [
      link(other),
      link(ID, -1),
      `${link().split("~")[0]}~forged`,
      resumeTokenFor(ID, new Date()),
      claimFor(ID),
      "",
      42,
    ]) {
      const { status, code } = await checkout(
        { payToken, expectedChargeCents: 13_000 },
        noCookie,
      );
      expect({ status, code }).toEqual({ status: 403, code: "not_yours" });
    }
    expect(bookingUpdates).toEqual([]);
    expect(inserts).toEqual([]);
  });

  test("it opens nothing for a booking that is no longer waiting for its payment", async () => {
    booking = { ...booking, status: "confirmed" };
    expect(
      await checkout(
        { payToken: link(), expectedChargeCents: 13_000 },
        noCookie,
      ),
    ).toMatchObject({ status: 409, code: "not_open" });
    booking = { ...BOOKING, status: "cancelled" };
    expect(
      (
        await checkout(
          { payToken: link(), expectedChargeCents: 13_000 },
          noCookie,
        )
      ).status,
    ).toBe(409);
    booking = { ...BOOKING, payment_status: "paid", amount_paid_eur: 130 };
    expect(
      await checkout(
        { payToken: link(), expectedChargeCents: 13_000 },
        noCookie,
      ),
    ).toMatchObject({ status: 409, code: "already_paid" });
    expect(bookingUpdates).toEqual([]);
  });

  test("the bank sends her back to the page of her link, and to the confirmation, in her language", async () => {
    const urlsOf = async (locale: unknown) => {
      const token = link();
      const res = await POST(
        new NextRequest(
          "https://app.example.test/api/checkout/booking-session",
          {
            method: "POST",
            body: JSON.stringify({
              bookingId: ID,
              payToken: token,
              expectedChargeCents: 13_000,
              ...(locale === undefined ? {} : { locale }),
            }),
          },
        ),
      );
      const json = (await res.json()) as { Ds_MerchantParameters: string };
      const sent = JSON.parse(
        Buffer.from(json.Ds_MerchantParameters, "base64").toString("utf8"),
      ) as Record<string, string>;
      return { token, sent };
    };
    const es = await urlsOf("es");
    expect(es.sent.DS_MERCHANT_URLKO).toBe(
      `${APP}/es/reserva/pagar/${encodeURIComponent(es.token)}`,
    );
    expect(es.sent.DS_MERCHANT_URLOK).toContain(
      `${APP}/es/booking/confirmation?`,
    );
    for (const locale of ["en", undefined, "fr", 5]) {
      const en = await urlsOf(locale);
      expect(en.sent.DS_MERCHANT_URLKO).toBe(
        `${APP}/booking/pay/${encodeURIComponent(en.token)}`,
      );
      expect(en.sent.DS_MERCHANT_URLOK).toContain(
        `${APP}/booking/confirmation?`,
      );
    }
  });

  test("with the claim the returns are the web form's, whatever a body says", async () => {
    const res = await POST(
      new NextRequest("https://app.example.test/api/checkout/booking-session", {
        method: "POST",
        headers: claimed(),
        body: JSON.stringify({ bookingId: ID, locale: "es" }),
      }),
    );
    const json = (await res.json()) as { Ds_MerchantParameters: string };
    const sent = JSON.parse(
      Buffer.from(json.Ds_MerchantParameters, "base64").toString("utf8"),
    ) as Record<string, string>;
    expect(sent.DS_MERCHANT_URLKO).toBe(
      `${APP}/booking?payment=cancel&bookingId=${ID}`,
    );
    expect(sent.DS_MERCHANT_URLOK).toContain(`${APP}/booking/confirmation?`);
  });

  test("the claim still works as it did, with or without a link in the body", async () => {
    expect((await checkout({})).status).toBe(200);
    expect(
      (await checkout({ payToken: "nonsense", expectedChargeCents: 13_000 }))
        .status,
    ).toBe(200);
  });
});

describe("deployed before the migration: the checkout is exactly what it was", () => {
  test("no query after the one that finds the column missing names it, and a paid-in-between booking is still `already_paid`", async () => {
    writeRefused = true;
    const { status, code } = await checkout({});
    expect(status).toBe(409);
    expect(code).toBe("already_paid");
    expect(inserts).toEqual([]);
    const naming = legacyChains.filter((q) =>
      JSON.stringify(q.steps).includes("coupon_id"),
    );
    // Only the read that asked for the column, and it was the first about
    // the booking's coupon: no filter, no update, no delete, no function.
    expect(naming).toHaveLength(1);
    expect(naming[0]!.steps.map((step) => step[0])).toEqual([
      "select",
      "eq",
      "maybeSingle",
    ]);
    expect(legacyChains.filter((q) => q.table.startsWith("coupon"))).toEqual(
      [],
    );
  });

  test("an order is opened at the whole price, with no condition on a column that is not there", async () => {
    const { status, sent } = await checkout({});
    expect(status).toBe(200);
    expect(sent?.DS_MERCHANT_AMOUNT).toBe("13000");
    const writes = legacyChains.filter((q) =>
      q.steps.some((step) => step[0] === "update"),
    );
    expect(writes).toHaveLength(1);
    expect(writes[0]!.steps.map((step) => step.slice(0, 2))).toEqual([
      ["update", expect.any(Object)],
      ["eq", "id"],
      ["eq", "status"],
      ["in", "payment_status"],
      ["select", "id"],
    ]);
    // The history is the one it always was.
    expect(inserts).toHaveLength(1);
    expect(Object.keys(inserts[0]!.payload as object).sort()).toEqual([
      "amountEur",
      "orderId",
    ]);
    expect(String(inserts[0]!.summary)).not.toContain("cupón");
  });

  test("a coupon read that fails for any other reason opens no payment", async () => {
    // Not a missing column: the database is there and could not answer.
    const failing = fakeAdminDb(couponTables(), {
      answer: (table, kind, chain) =>
        table === "bookings" &&
        kind === "select" &&
        String(chain.find((s) => s.name === "select")?.args[0]).includes(
          "coupon_id",
        )
          ? {
              data: null,
              error: {
                code: "57014",
                message: "canceling statement due to statement timeout",
              },
            }
          : undefined,
    });
    withCouponsDb = failing.db;
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const { status, code } = await checkout({});
    quiet.mockRestore();
    expect(status).toBe(503);
    expect(code).toBe("try_again");
    expect(failing.tables.booking_events).toEqual([]);
    expect(failing.tables.bookings![0]).toEqual(couponBooking());
  });
});

const COUPON_A = "c0000000-0000-4000-8000-00000000000a";
const COUPON_B = "c0000000-0000-4000-8000-00000000000b";
const ORDER_BEFORE = "790098209516";

const couponA = (extra: Row = {}): Row => ({
  id: COUPON_A,
  code: "WELCOME10",
  name: "Internal: never public",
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
  ...extra,
});

/** The booking as the form leaves it, carrying a coupon and an earlier order. */
const couponBooking = (extra: Row = {}): Row => ({
  id: ID,
  service_id: "manual-therapies",
  tier_id: "t-1",
  status: "pending",
  payment_status: "pending",
  amount_paid_eur: 0,
  email: "ana@x.com",
  coupon_id: COUPON_A,
  // An order opened earlier, priced with the coupon, maybe still open at the
  // bank: the price is the discounted one.
  price_eur: 117,
  stripe_session_id: ORDER_BEFORE,
  payment_mode: "full",
  ...extra,
});

const use = (extra: Row = {}): Row => ({
  id: `use-${ID}`,
  coupon_id: COUPON_A,
  booking_id: ID,
  email: "ana@x.com",
  contact_id: null,
  code: "WELCOME10",
  list_cents: 13000,
  discount_cents: 1300,
  final_cents: 11700,
  ...extra,
});

function couponTables(extra: Partial<Tables> = {}): Tables {
  return {
    bookings: [couponBooking()],
    service_tiers: [
      {
        id: "t-1",
        service_id: "manual-therapies",
        price_eur: 130,
        price_center_eur: 140,
      },
    ],
    coupons: [couponA()],
    coupon_redemptions: [],
    campaign_segments: [],
    app_settings: [
      {
        key: "payments",
        value: { depositPercent: 50, fullPaymentDiscountPercent: 0 },
      },
    ],
    booking_events: [],
    ...extra,
  };
}

type CouponWorld = {
  tables?: Partial<Tables>;
  answer?: (
    table: string,
    kind: Kind,
    chain: Step[],
  ) => Answer | undefined | Promise<Answer | undefined>;
  reserve?: (args: ReserveCouponArgs) => ReserveCouponAnswer;
  /** Runs when the release is called, before it decides: what another tab did meanwhile. */
  beforeRelease?: () => void;
  /** Runs when the reservation is called, before it decides (a payment that lands, a swap). */
  beforeReserve?: () => void;
  /**
   * The release does not come back until this settles (a slow database; or
   * never, for a hanging one). It has been ASKED by then, and decides after.
   */
  releaseGate?: Promise<unknown>;
};

/** The database WITH the column, the coupons and the function, for this test. */
function world(options: CouponWorld = {}) {
  const tables = couponTables(options.tables);
  // What the route did, in order: its writes to `bookings` and its calls of
  // the functions of the database.
  const sequence: string[] = [];
  const fake = fakeAdminDb(tables, {
    answer: async (table, kind, chain) => {
      if (table === "bookings" && kind === "update") {
        sequence.push("update:bookings");
      }
      return options.answer?.(table, kind, chain);
    },
  });
  const reserve = options.reserve ?? reserveCouponStub(tables);
  const release = releaseCouponUseStub(tables);
  const reserved: ReserveCouponArgs[] = [];
  const released: { p_booking_id: string }[] = [];
  const db = {
    from: fake.db.from,
    rpc: async (name: string, args: Record<string, unknown>) => {
      sequence.push(`rpc:${name}`);
      if (name === "release_coupon_use") {
        released.push(args as { p_booking_id: string });
        await options.releaseGate;
        options.beforeRelease?.();
        return release(args as { p_booking_id: string });
      }
      expect(name).toBe("reserve_coupon");
      reserved.push(args as unknown as ReserveCouponArgs);
      options.beforeReserve?.();
      return reserve(args as unknown as ReserveCouponArgs);
    },
  } as unknown as FakeDbClient;
  withCouponsDb = db;
  return { tables: fake.tables, log: fake.log, reserved, released, sequence };
}

const row = (w: ReturnType<typeof world>) => w.tables.bookings![0]!;
const writesOf = (w: ReturnType<typeof world>) =>
  w.log.filter(
    (q) => q.table === "bookings" && q.chain.some((s) => s.name === "update"),
  );
const noText = (value: unknown) => String(value).replace(/ /g, " ");

describe("a booking with a coupon (the database has the column)", () => {
  test("the coupon price is charged, written as the booking's price, reserved with the judge's numbers, and recorded", async () => {
    const w = world();
    const { status, sent, orderId } = await checkout({});
    expect(status).toBe(200);
    // 10 % of 130 €: 11 700 cents to the bank, and the same figure as the
    // booking's price (what the Redsys notification will judge against).
    expect(sent?.DS_MERCHANT_AMOUNT).toBe("11700");
    expect(row(w)).toMatchObject({
      price_eur: 117,
      payment_mode: "full",
      stripe_session_id: orderId,
      coupon_id: COUPON_A,
    });
    // The function was asked once, with the numbers the judge made.
    expect(w.reserved).toEqual([
      {
        p_coupon_id: COUPON_A,
        p_booking_id: ID,
        p_email: "ana@x.com",
        p_list_cents: 13000,
        p_discount_cents: 1300,
        p_final_cents: 11700,
      },
    ]);
    expect(w.tables.coupon_redemptions).toEqual([
      expect.objectContaining({
        booking_id: ID,
        coupon_id: COUPON_A,
        list_cents: 13000,
        discount_cents: 1300,
        final_cents: 11700,
      }),
    ]);
    // The one write is conditioned on the coupon it priced with.
    const [write] = writesOf(w);
    expect(writesOf(w)).toHaveLength(1);
    expect(write!.chain.map((s) => [s.name, ...s.args.slice(0, 2)])).toEqual([
      ["update", expect.any(Object)],
      ["eq", "id", ID],
      ["eq", "status", "pending"],
      ["in", "payment_status", ["pending", "failed"]],
      ["eq", "coupon_id", COUPON_A],
      ["select", "id"],
    ]);
    // The history: the line and the numbers, and none of the coupon's rules.
    expect(w.tables.booking_events).toHaveLength(1);
    const event = w.tables.booking_events![0]!;
    expect(event).toMatchObject({
      booking_id: ID,
      channel: "payment",
      event: "checkout",
      provider_id: orderId,
    });
    expect(noText(event.summary)).toBe(
      `Pago iniciado · 117,00 € · pedido ${orderId} · cupón WELCOME10 −13,00 €`,
    );
    expect(event.payload).toEqual({
      orderId,
      amountEur: 117,
      couponId: COUPON_A,
      couponCode: "WELCOME10",
      listCents: 13000,
      discountCents: 1300,
    });
    expect(JSON.stringify(event)).not.toMatch(
      /Internal|eligibility|max_redemptions|"name"/,
    );
  });

  test("a code or a coupon id in the request is never read: the booking's own coupon is the one", async () => {
    const w = world();
    const { sent } = await checkout({
      couponCode: "SOMETHING-ELSE",
      couponId: COUPON_B,
      coupon: { code: "X" },
      priceEur: 1,
      amountEur: 1,
    });
    expect(sent?.DS_MERCHANT_AMOUNT).toBe("11700");
    expect(w.reserved[0]!.p_coupon_id).toBe(COUPON_A);

    // A booking that carries none gets none, whatever the body says.
    const bare = world({
      tables: { bookings: [couponBooking({ coupon_id: null })] },
    });
    const plain = await checkout({
      couponCode: "WELCOME10",
      couponId: COUPON_A,
    });
    expect(plain.sent?.DS_MERCHANT_AMOUNT).toBe("13000");
    expect(bare.reserved).toEqual([]);
  });

  test("a retry for the same booking replaces its use (a retry is not blocked by its own), and opens a new order", async () => {
    const w = world({
      tables: {
        coupons: [couponA({ max_redemptions: 1 })],
        coupon_redemptions: [use({ discount_cents: 900, final_cents: 12100 })],
      },
    });
    const { status, orderId } = await checkout({});
    expect(status).toBe(200);
    expect(orderId).not.toBe(ORDER_BEFORE);
    expect(w.tables.coupon_redemptions).toHaveLength(1);
    expect(w.tables.coupon_redemptions![0]).toMatchObject({
      discount_cents: 1300,
      final_cents: 11700,
    });
  });

  test("no coupon: the whole price, conditioned on still carrying none, and a stale use is freed AFTER the price is rewritten", async () => {
    const w = world({
      tables: {
        bookings: [couponBooking({ coupon_id: null, price_eur: 117 })],
        coupon_redemptions: [use()],
      },
    });
    const { status, sent, orderId } = await checkout({});
    expect(status).toBe(200);
    expect(sent?.DS_MERCHANT_AMOUNT).toBe("13000");
    expect(row(w)).toMatchObject({
      price_eur: 130,
      stripe_session_id: orderId,
      coupon_id: null,
    });
    expect(w.reserved).toEqual([]);
    const [write] = writesOf(w);
    expect(
      write!.chain
        .filter((s) => s.name === "is")
        .map((s) => [s.name, ...s.args]),
    ).toEqual([["is", "coupon_id", null]]);
    // The stale use is gone, and it went AFTER the write that put the
    // coupon-free price on the booking, never before, and through the one
    // function that decides and deletes in a transaction: the route never
    // queries the table of the uses.
    expect(w.tables.coupon_redemptions).toEqual([]);
    expect(w.released).toEqual([{ p_booking_id: ID }]);
    expect(w.sequence).toEqual(["update:bookings", "rpc:release_coupon_use"]);
    expect(w.log.filter((q) => q.table === "coupon_redemptions")).toEqual([]);
    // The history is the plain one.
    const event = w.tables.booking_events![0]!;
    expect(Object.keys(event.payload as object).sort()).toEqual([
      "amountEur",
      "orderId",
    ]);
    expect(String(event.summary)).not.toContain("cupón");
  });

  test("the online discount beats the coupon: the online price is charged, the coupon is taken off, the use is freed after the write", async () => {
    const w = world({
      tables: {
        app_settings: [
          {
            key: "payments",
            value: { depositPercent: 50, fullPaymentDiscountPercent: 30 },
          },
        ],
        coupon_redemptions: [use()],
      },
    });
    const { status, sent } = await checkout({});
    expect(status).toBe(200);
    expect(sent?.DS_MERCHANT_AMOUNT).toBe("9100");
    expect(row(w)).toMatchObject({ price_eur: 91, coupon_id: null });
    expect(w.reserved).toEqual([]);
    expect(w.tables.coupon_redemptions).toEqual([]);
    expect(String(w.tables.booking_events![0]!.summary)).not.toContain("cupón");
  });

  test("the use is never freed when the write that rewrites the price did not happen", async () => {
    // Paid in the instant between the read and the write.
    const w = world({
      tables: {
        bookings: [couponBooking({ coupon_id: null })],
        coupon_redemptions: [use()],
      },
      answer: (table, kind) => {
        if (table === "bookings" && kind === "update") {
          Object.assign(w.tables.bookings![0]!, {
            payment_status: "paid",
            amount_paid_eur: 117,
          });
        }
        return undefined;
      },
    });
    const { status, code } = await checkout({});
    expect(status).toBe(409);
    expect(code).toBe("already_paid");
    expect(w.tables.coupon_redemptions).toEqual([use()]);
    expect(w.tables.booking_events).toEqual([]);
    // The release was not even asked for: a write that did not match schedules
    // nothing, however briefly.
    expect(w.released).toEqual([]);
    expect(w.sequence).not.toContain("rpc:release_coupon_use");
  });
});

describe("a coupon that stopped working opens no payment", () => {
  const untouchedOrder = (w: ReturnType<typeof world>) => {
    // The order open at the bank is not touched: not its number, not the
    // price it was opened at, not the use that its price depends on.
    expect(row(w)).toMatchObject({
      stripe_session_id: ORDER_BEFORE,
      price_eur: 117,
      status: "pending",
      payment_status: "pending",
    });
    expect(w.tables.booking_events).toEqual([]);
  };

  test.each([
    ["exhausted", "invalid"],
    ["inactive", "invalid"],
    ["expired", "invalid"],
    ["not_started", "invalid"],
    ["not_found", "invalid"],
    ["client_limit", "not_for_booking"],
    ["something new", "could_not_check"],
  ])(
    "the function says %s: 409 coupon_unavailable (%s), detached",
    async (word, reason) => {
      const w = world({
        tables: { coupon_redemptions: [use()] },
        reserve: () => ({ data: word, error: null }),
      });
      const res = await checkout({});
      expect(res.status).toBe(409);
      expect(res.code).toBe("coupon_unavailable");
      expect(res.reason).toBe(reason);
      expect(res.sent).toBeNull();
      expect(w.reserved).toHaveLength(1);
      expect(row(w).coupon_id).toBeNull();
      // Never freed while an order may be open at its discounted price.
      expect(w.tables.coupon_redemptions).toEqual([use()]);
      untouchedOrder(w);
    },
  );

  test("she presses Pay again: the coupon is off the booking, so the order opens at the whole price, and only then is the use freed", async () => {
    const w = world({
      tables: { coupon_redemptions: [use()] },
      reserve: () => ({ data: "exhausted", error: null }),
    });
    expect((await checkout({})).status).toBe(409);
    const again = await checkout({});
    expect(again.status).toBe(200);
    expect(again.sent?.DS_MERCHANT_AMOUNT).toBe("13000");
    expect(row(w)).toMatchObject({
      coupon_id: null,
      price_eur: 130,
      stripe_session_id: again.orderId,
    });
    expect(w.tables.coupon_redemptions).toEqual([]);
    expect(w.reserved).toHaveLength(1);
  });

  test("the answer is exactly the code, the public reason and a text, nothing of the coupon", async () => {
    world({ reserve: () => ({ data: "client_limit", error: null }) });
    const res = await POST(
      new NextRequest("https://app.example.test/api/checkout/booking-session", {
        method: "POST",
        headers: claimed(),
        body: JSON.stringify({ bookingId: ID }),
      }),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "Coupon is no longer available",
      code: "coupon_unavailable",
      reason: "not_for_booking",
    });
  });

  test("the judge refuses it (switched off, over, for another treatment): no function call, no order, the coupon off the booking", async () => {
    for (const [extra, reason] of [
      [{ active: false }, "invalid"],
      [{ ends_at: "2020-01-01T00:00:00Z" }, "invalid"],
      [{ tier_ids: [COUPON_B] }, "not_for_treatment"],
    ] as const) {
      const w = world({
        tables: { coupons: [couponA(extra)], coupon_redemptions: [use()] },
      });
      const res = await POST(
        new NextRequest(
          "https://app.example.test/api/checkout/booking-session",
          {
            method: "POST",
            headers: claimed(),
            body: JSON.stringify({ bookingId: ID }),
          },
        ),
      );
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({
        code: "coupon_unavailable",
        reason,
      });
      expect(w.reserved).toEqual([]);
      expect(row(w).coupon_id).toBeNull();
      expect(w.tables.coupon_redemptions).toEqual([use()]);
      untouchedOrder(w);
    }
  });

  test("the function refusing the booking itself is `not_open`; any other failure is `try_again`; nothing else changes", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const w1 = world({
      reserve: () => ({
        data: null,
        error: { code: "23514", message: "booking is not open for a coupon" },
      }),
    });
    expect(await checkout({})).toMatchObject({ status: 409, code: "not_open" });
    expect(row(w1)).toEqual(couponBooking());
    expect(w1.tables.booking_events).toEqual([]);

    for (const error of [
      { code: "PGRST202", message: "no such function" },
      { code: "57014", message: "timeout" },
      { message: "fetch failed" },
    ]) {
      const w = world({ reserve: () => ({ data: null, error }) });
      expect(await checkout({})).toMatchObject({
        status: 503,
        code: "try_again",
      });
      expect(row(w)).toEqual(couponBooking());
      expect(w.tables.booking_events).toEqual([]);
    }
    quiet.mockRestore();
  });
});

describe("the booking changed under the call", () => {
  test("another tab swaps or removes the coupon between the reserve and the write: `changed`, no order, no history", async () => {
    for (const next of [COUPON_B, null]) {
      const w = world({
        answer: (table, kind) => {
          if (table === "bookings" && kind === "update") {
            w.tables.bookings![0]!.coupon_id = next;
          }
          return undefined;
        },
      });
      const { status, code, sent } = await checkout({});
      expect({ status, code, sent }).toEqual({
        status: 409,
        code: "changed",
        sent: null,
      });
      // The price written is never one for a coupon the booking no longer
      // holds: the order and the price are as they were.
      expect(row(w)).toMatchObject({
        stripe_session_id: ORDER_BEFORE,
        price_eur: 117,
        coupon_id: next,
      });
      expect(w.tables.booking_events).toEqual([]);
      // The use this call reserved stays: the next opening replaces it or
      // deletes it, and cancelling the booking frees it.
      expect(w.reserved).toHaveLength(1);
      expect(w.tables.coupon_redemptions).toHaveLength(1);
    }
  });

  test("a coupon applied in another tab to a booking that had none: the price made without it is not written", async () => {
    const w = world({
      tables: { bookings: [couponBooking({ coupon_id: null })] },
      answer: (table, kind) => {
        if (table === "bookings" && kind === "update") {
          w.tables.bookings![0]!.coupon_id = COUPON_A;
        }
        return undefined;
      },
    });
    const { status, code } = await checkout({});
    expect({ status, code }).toEqual({ status: 409, code: "changed" });
    expect(row(w)).toMatchObject({
      price_eur: 117,
      stripe_session_id: ORDER_BEFORE,
    });
    expect(w.tables.booking_events).toEqual([]);
  });

  test("paid in that instant: `already_paid`, the order and the price are the payment's", async () => {
    const w = world({
      answer: (table, kind) => {
        if (table === "bookings" && kind === "update") {
          Object.assign(w.tables.bookings![0]!, {
            payment_status: "paid",
            amount_paid_eur: 117,
          });
        }
        return undefined;
      },
    });
    const { status, code } = await checkout({});
    expect({ status, code }).toEqual({ status: 409, code: "already_paid" });
    expect(row(w)).toMatchObject({ stripe_session_id: ORDER_BEFORE });
    expect(w.tables.booking_events).toEqual([]);
  });

  test("a write the database refuses is `try_again`, never 'already paid'", async () => {
    world({
      answer: (table, kind) =>
        table === "bookings" && kind === "update"
          ? { data: null, error: { code: "57014", message: "timeout" } }
          : undefined,
    });
    const { status, code } = await checkout({});
    expect({ status, code }).toEqual({ status: 503, code: "try_again" });
  });
});

describe("the route is thin, and the coupon is the booking's", () => {
  const source = readFileSync(join(import.meta.dir, "route.ts"), "utf8");
  const code = source
    .split("\n")
    .filter((line) => !/^\s*(\/\/|\/?\*)/.test(line))
    .join("\n");

  test("the route never names the column or the use table: that is the coupon module's", () => {
    expect(code).not.toMatch(/coupon_id|coupon_redemptions|reserve_coupon/);
  });

  test("the claim is checked before the coupon is looked at, and the body carries no coupon", () => {
    const claim = code.indexOf("holdsClaim(");
    const resolver = code.indexOf("resolveCheckoutCoupon(");
    expect(claim).toBeGreaterThan(-1);
    expect(resolver).toBeGreaterThan(claim);
    const body = /type CheckoutBody = \{[\s\S]*?\n\};/.exec(code)![0];
    expect(body).not.toMatch(/coupon/i);
  });

  test("the price written and the amount charged come from the plan or the ordinary charge, in that order", () => {
    expect(code).toContain("coupon.chargeCents");
    expect(code).toContain("guardCoupon(");
    expect(code.indexOf("guardCoupon(")).toBeLessThan(
      code.indexOf("scheduleStaleUseRelease("),
    );
    expect(code.indexOf("scheduleStaleUseRelease(")).toBeLessThan(
      code.indexOf("recordBookingEvent("),
    );
  });

  test("the release is scheduled, never awaited, and the route never calls the one that waits", () => {
    expect(code).not.toMatch(/await\s+scheduleStaleUseRelease/);
    expect(code).not.toMatch(/\breleaseStaleUse\b/);
    expect(code.match(/scheduleStaleUseRelease\(/g)).toHaveLength(1);
  });
});

describe("another tab of the same client, between the route's write and its release", () => {
  test("it applies the coupon and reserves: its LIVE use survives the release, and the booking carries the coupon", async () => {
    const w = world({
      tables: {
        bookings: [couponBooking({ coupon_id: null, price_eur: 117 })],
        // The use of an earlier order, priced with a coupon she took off.
        coupon_redemptions: [use()],
      },
      beforeRelease: () => {
        // Tab B: `setBookingCoupon` puts the coupon on the booking, and its
        // checkout reserves the use (the row is replaced with its numbers).
        w.tables.bookings![0]!.coupon_id = COUPON_A;
        const answer = reserveCouponStub(w.tables)({
          p_coupon_id: COUPON_A,
          p_booking_id: ID,
          p_email: "ana@x.com",
          p_list_cents: 13000,
          p_discount_cents: 1000,
          p_final_cents: 12000,
        });
        expect(answer.data).toBe("ok");
      },
    });
    const { status, sent } = await checkout({});
    // Tab A's own order was opened at the whole price, as it was asked for.
    expect(status).toBe(200);
    expect(sent?.DS_MERCHANT_AMOUNT).toBe("13000");
    expect(w.released).toEqual([{ p_booking_id: ID }]);
    // And the use tab B reserved is still there: not deleted by tab A's late
    // release, which the database function turned into a no-op.
    expect(row(w).coupon_id).toBe(COUPON_A);
    expect(w.tables.coupon_redemptions).toEqual([
      expect.objectContaining({
        booking_id: ID,
        coupon_id: COUPON_A,
        discount_cents: 1000,
        final_cents: 12000,
      }),
    ]);
    expect(w.tables.coupon_redemptions).toHaveLength(1);
  });

  test("it applies the coupon and has not reserved yet: nothing to free, and the later reservation writes its own row", async () => {
    const w = world({
      tables: {
        bookings: [couponBooking({ coupon_id: null, price_eur: 117 })],
        coupon_redemptions: [use()],
      },
      beforeRelease: () => {
        w.tables.bookings![0]!.coupon_id = COUPON_A;
      },
    });
    expect((await checkout({})).status).toBe(200);
    // The old row stays (the booking carries a coupon again): tab B's own
    // checkout replaces it with its numbers when it reserves.
    expect(w.tables.coupon_redemptions).toEqual([use()]);
  });

  test("nothing happened meanwhile: the stale use goes, as it always did", async () => {
    const w = world({
      tables: {
        bookings: [couponBooking({ coupon_id: null, price_eur: 117 })],
        coupon_redemptions: [use()],
      },
    });
    expect((await checkout({})).status).toBe(200);
    expect(w.tables.coupon_redemptions).toEqual([]);
  });
});

describe("the brake on taking a coupon's use", () => {
  // The brake says so in the log, which is not what these tests are about.
  let quiet: ReturnType<typeof spyOn>;
  beforeEach(() => {
    quiet = spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => quiet.mockRestore());

  const from = (ip: string) => ({
    ...claimed(),
    "x-forwarded-for": `${ip}, 10.0.0.1`,
  });

  test("the 31st use one caller takes in ten minutes is `try_again`, nothing is reserved, and another caller is not held by it", async () => {
    const w = world();
    const mine = from("198.51.100.77");
    for (let attempt = 0; attempt < 30; attempt++) {
      expect((await checkout({}, mine)).status).toBe(200);
    }
    const over = await checkout({}, mine);
    expect({ status: over.status, code: over.code, sent: over.sent }).toEqual({
      status: 503,
      code: "try_again",
      sent: null,
    });
    expect(w.reserved).toHaveLength(30);
    // The booking is as the 30th checkout left it: nothing new was opened.
    const ordersBefore = w.tables.booking_events!.length;
    expect(ordersBefore).toBe(30);

    // Somebody else, from another address.
    expect((await checkout({}, from("198.51.100.78"))).status).toBe(200);
    // And no address (local development) is nobody to count.
    expect((await checkout({})).status).toBe(200);
  });

  test("an ordinary checkout is never counted: the held caller can still pay a booking that carries no coupon", async () => {
    const w = world();
    const held = from("198.51.100.79");
    for (let attempt = 0; attempt < 31; attempt++) await checkout({}, held);
    expect((await checkout({}, held)).status).toBe(503);
    // She takes the coupon off (or the booking never had one): the ordinary
    // price opens whatever the brake says about coupons.
    w.tables.bookings![0]!.coupon_id = null;
    const { status, sent } = await checkout({}, held);
    expect(status).toBe(200);
    expect(sent?.DS_MERCHANT_AMOUNT).toBe("13000");
  });
});

describe("prices with cents", () => {
  for (const [tier, price, cents] of [
    ["t-1999", 19.99, "1999"],
    ["t-7010", 70.1, "7010"],
  ] as const) {
    test(`${price} €, ordinary checkout, before the migration: ${cents} cents to the bank and ${price} stored`, async () => {
      booking = { ...booking, tier_id: tier };
      const { status, sent } = await checkout({});
      expect(status).toBe(200);
      expect(sent?.DS_MERCHANT_AMOUNT).toBe(cents);
      expect(bookingUpdates[0]?.price_eur).toBe(price);
    });

    test(`${price} €, ordinary checkout, with the column: the same`, async () => {
      const w = world({
        tables: {
          bookings: [couponBooking({ coupon_id: null })],
          service_tiers: [
            {
              id: "t-1",
              service_id: "manual-therapies",
              price_eur: price,
              price_center_eur: 99,
            },
          ],
        },
      });
      const { sent } = await checkout({});
      expect(sent?.DS_MERCHANT_AMOUNT).toBe(cents);
      expect(row(w).price_eur).toBe(price);
    });
  }

  test("a 10 % online discount on 19.99 is 17.99, not a truncation", async () => {
    storedSettings = { depositPercent: 50, fullPaymentDiscountPercent: 10 };
    booking = { ...booking, tier_id: "t-1999" };
    const { sent } = await checkout({});
    expect(sent?.DS_MERCHANT_AMOUNT).toBe("1799");
    expect(bookingUpdates[0]?.price_eur).toBe(17.99);
  });

  test.each([
    // A fixed coupon, in cents, off a price with cents.
    [
      19.99,
      { discount_type: "fixed", discount_value: 500 },
      "1499",
      14.99,
      500,
    ],
    [70.1, { discount_type: "fixed", discount_value: 150 }, "6860", 68.6, 150],
    [70.1, { discount_type: "fixed", discount_value: 1 }, "7009", 70.09, 1],
    // A percent coupon on a price with cents.
    [
      70.1,
      { discount_type: "percent", discount_value: 10 },
      "6309",
      63.09,
      701,
    ],
    [
      19.99,
      { discount_type: "percent", discount_value: 15 },
      "1699",
      16.99,
      300,
    ],
  ] as const)(
    "%d € with %j: %s cents charged, %d stored, %d reserved off",
    async (price, coupon, amount, stored, discount) => {
      const w = world({
        tables: {
          coupons: [couponA(coupon)],
          service_tiers: [
            {
              id: "t-1",
              service_id: "manual-therapies",
              price_eur: price,
              price_center_eur: 99,
            },
          ],
        },
      });
      const { status, sent, orderId } = await checkout({});
      expect(status).toBe(200);
      expect(sent?.DS_MERCHANT_AMOUNT).toBe(amount);
      expect(row(w)).toMatchObject({
        price_eur: stored,
        stripe_session_id: orderId,
      });
      // What was reserved is what was charged: list = discount + final.
      const listCents = Math.round(price * 100);
      expect(w.reserved).toEqual([
        {
          p_coupon_id: COUPON_A,
          p_booking_id: ID,
          p_email: "ana@x.com",
          p_list_cents: listCents,
          p_discount_cents: discount,
          p_final_cents: Number(amount),
        },
      ]);
      expect(w.tables.booking_events![0]!.payload).toMatchObject({
        amountEur: stored,
        listCents,
        discountCents: discount,
      });
    },
  );
});

/**
 * The structural guard: the charge is never one she did not see. A form with a
 * coupon in play says what it showed (`expectedChargeCents`), and the route
 * opens the order only if the charge it computes is exactly that. A mismatch is
 * `changed` BEFORE the use is reserved, before any write (not even the coupon
 * taken off) and before an order exists; a malformed figure is refused, never
 * read as "no expectation". Without the key, everything above is untouched.
 */
describe("the price she was shown (expectedChargeCents)", () => {
  const EARLIER_USE = use();

  /** Nothing was reserved, written, ordered or recorded. */
  const nothingHappened = (w: ReturnType<typeof world>) => {
    expect(w.reserved).toEqual([]);
    expect(w.released).toEqual([]);
    expect(w.sequence).toEqual([]);
    expect(writesOf(w)).toEqual([]);
    expect(w.tables.booking_events).toEqual([]);
  };

  describe("a booking with a coupon the judge accepts", () => {
    test("the figure on screen is the judge's charge: it proceeds exactly as without the key", async () => {
      const w = world();
      const { status, sent, orderId } = await checkout({
        expectedChargeCents: 11700,
      });
      expect(status).toBe(200);
      expect(sent?.DS_MERCHANT_AMOUNT).toBe("11700");
      expect(row(w)).toMatchObject({
        price_eur: 117,
        stripe_session_id: orderId,
        coupon_id: COUPON_A,
      });
      expect(w.reserved).toHaveLength(1);
      expect(w.tables.booking_events).toHaveLength(1);
    });

    test("any other figure is `changed` before the use is reserved: nothing reserved, written, ordered or recorded", async () => {
      // She saw the ordinary price, or a stale coupon price, or a wrong one.
      for (const shown of [13000, 11800, 11699, 1]) {
        const w = world();
        const answer = await checkout({ expectedChargeCents: shown });
        expect({
          status: answer.status,
          code: answer.code,
          sent: answer.sent,
        }).toEqual({ status: 409, code: "changed", sent: null });
        nothingHappened(w);
        // The order open at the bank, the price and the use are as they were.
        expect(row(w)).toMatchObject({
          stripe_session_id: ORDER_BEFORE,
          price_eur: 117,
          coupon_id: COUPON_A,
        });
        expect(w.tables.coupon_redemptions).toEqual([]);
      }
    });

    test("it says the price changed, in the shape the form reads", async () => {
      world();
      const res = await POST(
        new NextRequest(
          "https://app.example.test/api/checkout/booking-session",
          {
            method: "POST",
            headers: claimed(),
            body: JSON.stringify({ bookingId: ID, expectedChargeCents: 1 }),
          },
        ),
      );
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({
        error: "Price changed",
        code: "changed",
      });
    });

    test("a mismatch spends none of her attempts at taking a use", async () => {
      // The brake is counted only when a use is about to be taken; a screen that
      // asks again must not use it up. Thirty-one mismatches from one caller
      // leave the next honest one through.
      const headers = { ...claimed(), "x-forwarded-for": "203.0.113.77" };
      for (let i = 0; i < 31; i++) {
        world();
        const { status } = await checkout({ expectedChargeCents: 1 }, headers);
        expect(status).toBe(409);
      }
      world();
      const ok = await checkout({ expectedChargeCents: 11700 }, headers);
      expect(ok.status).toBe(200);
    });
  });

  describe("a booking whose coupon the online discount beats", () => {
    // The coupon's earlier use, as a fresh row for each world (the fake
    // database changes the rows it is given).
    const earlierUse = () => ({ ...EARLIER_USE });
    const beaten = () =>
      world({
        tables: {
          app_settings: [
            {
              key: "payments",
              value: { depositPercent: 50, fullPaymentDiscountPercent: 30 },
            },
          ],
          coupon_redemptions: [earlierUse()],
        },
      });

    test("the online price is what she was shown: the coupon is taken off and the order opens", async () => {
      const w = beaten();
      const { status, sent } = await checkout({ expectedChargeCents: 9100 });
      expect(status).toBe(200);
      expect(sent?.DS_MERCHANT_AMOUNT).toBe("9100");
      expect(row(w)).toMatchObject({ price_eur: 91, coupon_id: null });
      expect(w.reserved).toEqual([]);
    });

    test("anything else (the coupon price she once saw) is `changed` BEFORE the coupon is taken off: the booking is untouched", async () => {
      for (const shown of [11700, 13000]) {
        const w = beaten();
        const { status, code, sent } = await checkout({
          expectedChargeCents: shown,
        });
        expect({ status, code, sent }).toEqual({
          status: 409,
          code: "changed",
          sent: null,
        });
        // Not detached, not repriced, not released, no order, no history.
        expect(row(w)).toMatchObject({
          coupon_id: COUPON_A,
          price_eur: 117,
          stripe_session_id: ORDER_BEFORE,
        });
        expect(w.tables.coupon_redemptions).toEqual([EARLIER_USE]);
        nothingHappened(w);
      }
    });
  });

  describe("a booking with no coupon (the ordinary, online-only price)", () => {
    const bare = (extra: Partial<Tables> = {}) =>
      world({
        tables: {
          bookings: [couponBooking({ coupon_id: null, price_eur: 130 })],
          ...extra,
        },
      });

    test("the ordinary price is what she was shown: it proceeds", async () => {
      const w = bare();
      const { status, sent } = await checkout({ expectedChargeCents: 13000 });
      expect(status).toBe(200);
      expect(sent?.DS_MERCHANT_AMOUNT).toBe("13000");
      expect(row(w)).toMatchObject({ price_eur: 130, coupon_id: null });
    });

    test("she was shown a coupon's price but the booking carries none (the judge failed for a moment and took it off): `changed`, nothing opened or written", async () => {
      const w = bare();
      const { status, code, sent } = await checkout({
        expectedChargeCents: 11700,
      });
      expect({ status, code, sent }).toEqual({
        status: 409,
        code: "changed",
        sent: null,
      });
      expect(row(w)).toMatchObject({
        price_eur: 130,
        stripe_session_id: ORDER_BEFORE,
      });
      nothingHappened(w);
    });

    test("the online discount of the settings is part of the ordinary price, and the settings are read once for the comparison AND the charge", async () => {
      const w = bare({
        app_settings: [
          {
            key: "payments",
            value: { depositPercent: 50, fullPaymentDiscountPercent: 10 },
          },
        ],
      });
      const { status, sent } = await checkout({ expectedChargeCents: 11700 });
      expect(status).toBe(200);
      expect(sent?.DS_MERCHANT_AMOUNT).toBe("11700");
      expect(w.log.filter((q) => q.table === "app_settings")).toHaveLength(1);

      const stale = bare({
        app_settings: [
          {
            key: "payments",
            value: { depositPercent: 50, fullPaymentDiscountPercent: 10 },
          },
        ],
      });
      // She was shown the price before the discount was switched on.
      const changed = await checkout({ expectedChargeCents: 13000 });
      expect(changed.status).toBe(409);
      expect(changed.code).toBe("changed");
      expect(writesOf(stale)).toEqual([]);
    });
  });

  describe("on a database without the coupons' column (deployed before the migration)", () => {
    test("the online-only price is compared too: a match proceeds, a mismatch opens nothing", async () => {
      storedSettings = { depositPercent: 50, fullPaymentDiscountPercent: 10 };
      const ok = await checkout({ expectedChargeCents: 11700 });
      expect(ok.status).toBe(200);
      expect(ok.sent?.DS_MERCHANT_AMOUNT).toBe("11700");
      bookingUpdates = [];
      inserts = [];
      const no = await checkout({ expectedChargeCents: 13000 });
      expect({ status: no.status, code: no.code, sent: no.sent }).toEqual({
        status: 409,
        code: "changed",
        sent: null,
      });
      expect(bookingUpdates).toEqual([]);
      expect(inserts).toEqual([]);
    });
  });

  describe("a malformed expectation is refused, never read as no expectation", () => {
    test.each([
      ["zero", 0],
      ["negative", -11700],
      ["a fraction", 11700.5],
      ["text", "11700"],
      ["null", null],
      ["a boolean", true],
      ["a list", [11700]],
      ["an object", { cents: 11700 }],
      ["a number too big to be exact", 2 ** 60],
    ])(
      "%s: 400 invalid_request, and nothing is read or written",
      async (_, value) => {
        const w = world();
        const { status, code } = await checkout({ expectedChargeCents: value });
        expect({ status, code }).toEqual({
          status: 400,
          code: "invalid_request",
        });
        // Not a query of any table: it is refused before the booking is read.
        expect(w.log).toEqual([]);
        nothingHappened(w);
      },
    );

    test("on a database without the column too", async () => {
      const { status, code } = await checkout({ expectedChargeCents: "x" });
      expect({ status, code }).toEqual({
        status: 400,
        code: "invalid_request",
      });
      expect(bookingUpdates).toEqual([]);
      expect(legacyChains).toEqual([]);
    });
  });

  describe("without the key, the route is what it was", () => {
    test("a coupon booking, a bare one and the legacy database all open with no comparison and no extra read of the settings", async () => {
      const coupon = world();
      expect((await checkout({})).sent?.DS_MERCHANT_AMOUNT).toBe("11700");
      // The settings were read by the judge only.
      expect(coupon.log.filter((q) => q.table === "app_settings")).toHaveLength(
        1,
      );

      const bare = world({
        tables: {
          bookings: [couponBooking({ coupon_id: null, price_eur: 130 })],
        },
      });
      expect((await checkout({})).sent?.DS_MERCHANT_AMOUNT).toBe("13000");
      expect(bare.log.filter((q) => q.table === "app_settings")).toHaveLength(
        1,
      );

      withCouponsDb = null;
      expect((await checkout({})).sent?.DS_MERCHANT_AMOUNT).toBe("13000");
    });

    test("the key is never read as a price: a figure that matches changes nothing about what is charged", async () => {
      // The route charges what IT computes; the expectation only gates.
      const w = world();
      const { sent } = await checkout({ expectedChargeCents: 11700 });
      expect(sent?.DS_MERCHANT_AMOUNT).toBe("11700");
      expect(row(w)).toMatchObject({ price_eur: 117 });
    });
  });
});

describe("the online price the preview shows is the one the route charges", () => {
  // The guard compares a figure the preview made (`bestCharge`) with one the
  // route makes (`fullPaymentCharge`). If they ever rounded differently, a
  // coupon beaten by the online discount could never be paid: `changed` every
  // time. They are held together here.
  test("for every price in a grid and every discount the settings allow, the two make the same cents", async () => {
    const { bestCharge } = await import("@/lib/coupons/rules");
    const { fullPaymentCharge } = await import("@/lib/payments/amounts");
    for (const eur of [19.99, 25, 49.5, 70.1, 81, 99.99, 130, 165]) {
      for (let percent = 0; percent <= 50; percent++) {
        const listCents = Math.round(eur * 100);
        const online = bestCharge({
          listCents,
          onlineDiscountPercent: percent,
          coupon: null,
        }).chargeCents;
        const route = Math.round(
          fullPaymentCharge(eur, { fullPaymentDiscountPercent: percent })
            .chargeEur * 100,
        );
        expect(online).toBe(route);
      }
    }
  });
});

/** A promise settled from outside, for a database that answers when the test says. */
function deferred() {
  let open: () => void = () => {};
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const TOO_LONG = "waited";

describe("the release of a stale use is off the buyer's path", () => {
  // The use of an earlier order, on a booking that carries no coupon now.
  const stale = (earlier: Row) => ({
    bookings: [couponBooking({ coupon_id: null, price_eur: 117 })],
    coupon_redemptions: [earlier],
  });

  test("a release that never comes back costs her nothing: the answer, the price and the history are all there", async () => {
    const w = world({
      tables: stale(use()),
      releaseGate: new Promise(() => {}),
    });
    const outcome = await Promise.race([
      checkout({}),
      sleep(1000).then(() => TOO_LONG),
    ]);
    expect(outcome).not.toBe(TOO_LONG);
    const { status, sent, orderId } = outcome as Awaited<
      ReturnType<typeof checkout>
    >;
    expect({ status, amount: sent?.DS_MERCHANT_AMOUNT }).toEqual({
      status: 200,
      amount: "13000",
    });
    // Written, and recorded, with the release still out.
    expect(row(w)).toMatchObject({
      price_eur: 130,
      stripe_session_id: orderId,
    });
    expect(w.tables.booking_events).toHaveLength(1);
    // It WAS asked, after the write; it has not freed anything yet.
    expect(w.sequence).toEqual(["update:bookings", "rpc:release_coupon_use"]);
    expect(w.tables.coupon_redemptions).toEqual([use()]);
  });

  test("a slow release is finished afterwards, and what it frees is the same row it always freed", async () => {
    const gate = deferred();
    const w = world({ tables: stale(use()), releaseGate: gate.promise });
    const outcome = await Promise.race([
      checkout({}),
      sleep(1000).then(() => TOO_LONG),
    ]);
    expect(outcome).not.toBe(TOO_LONG);
    expect((outcome as { status: number }).status).toBe(200);
    // The answer is out, and the use is still counted...
    expect(w.tables.coupon_redemptions).toEqual([use()]);
    // ...until the database comes back.
    gate.open();
    await sleep(20);
    expect(w.tables.coupon_redemptions).toEqual([]);
  });

  test("a release that fails is logged and nobody hears of it", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const w = world({ tables: stale(use()) });
    const failing = withCouponsDb as unknown as {
      rpc: (name: string, args: unknown) => Promise<unknown>;
    };
    const original = failing.rpc;
    failing.rpc = async (name, args) =>
      name === "release_coupon_use"
        ? { data: null, error: { code: "57014", message: "timeout" } }
        : original(name, args);
    const { status } = await checkout({});
    await sleep(10);
    quiet.mockRestore();
    expect(status).toBe(200);
    expect(w.tables.coupon_redemptions).toEqual([use()]);
  });

  test("it is asked after the write and never before: the order is the invariant", async () => {
    const w = world({ tables: stale(use()) });
    await checkout({});
    expect(w.sequence.indexOf("update:bookings")).toBeGreaterThan(-1);
    expect(w.sequence.indexOf("rpc:release_coupon_use")).toBeGreaterThan(
      w.sequence.indexOf("update:bookings"),
    );
  });
});

describe("a payment that lands before the use can be reserved", () => {
  const landsPaid = (w: ReturnType<typeof world>) => () => {
    Object.assign(w.tables.bookings![0]!, {
      payment_status: "paid",
      amount_paid_eur: 117,
    });
  };

  test("the function refuses the booking, money is held: `already_paid`, and the form shows it as paid", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const w: ReturnType<typeof world> = world({
      beforeReserve: () => landsPaid(w)(),
    });
    const { status, code, sent } = await checkout({});
    quiet.mockRestore();
    expect({ status, code, sent }).toEqual({
      status: 409,
      code: "already_paid",
      sent: null,
    });
    // Nothing of this call was written.
    expect(w.tables.booking_events).toEqual([]);
    expect(row(w)).toMatchObject({ stripe_session_id: ORDER_BEFORE });
    expect(w.tables.coupon_redemptions).toEqual([]);
  });

  test("the function refuses it and no money is held (a booking that stopped being open): still `not_open`", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const w: ReturnType<typeof world> = world({
      beforeReserve: () => {
        w.tables.bookings![0]!.status = "cancelled";
      },
    });
    const { status, code } = await checkout({});
    quiet.mockRestore();
    expect({ status, code }).toEqual({ status: 409, code: "not_open" });
  });
});

describe("the booking no longer carries the coupon being reserved", () => {
  test("another tab swapped it between the read and the reservation: `changed`, nothing detached, the other tab's use untouched", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const w: ReturnType<typeof world> = world({
      tables: {
        coupons: [
          couponA(),
          couponA({ id: COUPON_B, code: "SPRING5", discount_value: 20 }),
        ],
        // The other tab's own use of B, already reserved.
        coupon_redemptions: [
          use({
            coupon_id: COUPON_B,
            code: "SPRING5",
            discount_cents: 2600,
            final_cents: 10400,
          }),
        ],
      },
      beforeReserve: () => {
        w.tables.bookings![0]!.coupon_id = COUPON_B;
      },
    });
    const { status, code, sent } = await checkout({});
    quiet.mockRestore();
    expect({ status, code, sent }).toEqual({
      status: 409,
      code: "changed",
      sent: null,
    });
    // The booking carries what the other tab chose (nothing was detached) and
    // its row of B is as it was, not replaced by A's.
    expect(row(w)).toMatchObject({
      coupon_id: COUPON_B,
      stripe_session_id: ORDER_BEFORE,
      price_eur: 117,
    });
    expect(w.tables.coupon_redemptions).toEqual([
      expect.objectContaining({ coupon_id: COUPON_B, discount_cents: 2600 }),
    ]);
    expect(writesOf(w)).toEqual([]);
    expect(w.tables.booking_events).toEqual([]);
  });

  test("another tab took the coupon off: `changed`, and no use is left that no booking carries", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const w: ReturnType<typeof world> = world({
      beforeReserve: () => {
        w.tables.bookings![0]!.coupon_id = null;
      },
    });
    const { status, code } = await checkout({});
    quiet.mockRestore();
    expect({ status, code }).toEqual({ status: 409, code: "changed" });
    expect(row(w).coupon_id).toBeNull();
    expect(w.tables.coupon_redemptions).toEqual([]);
    expect(writesOf(w)).toEqual([]);
  });
});

describe("a price whose cents are not exact in floating point", () => {
  // 4.35 * 100 is 434.99999999999994: a floor instead of a round is one cent
  // short, and a form that was shown the right figure would be told the price
  // changed (or a bank asked for the wrong one).
  const PRICES = [
    [4.35, 435],
    [19.99, 1999],
    [70.1, 7010],
    [8.2, 820],
  ] as const;

  const FIXED = (cents: number) => ({
    discount_type: "fixed",
    discount_value: cents,
  });

  describe.each(PRICES)("%d €", (price, cents) => {
    test("an ordinary checkout, before the migration, accepts the key it was shown", async () => {
      TIERS["t-frac"] = {
        service_id: "manual-therapies",
        price_eur: price,
        price_center_eur: 99,
      };
      booking = { ...booking, tier_id: "t-frac" };
      try {
        const ok = await checkout({ expectedChargeCents: cents });
        expect(ok.status).toBe(200);
        expect(ok.sent?.DS_MERCHANT_AMOUNT).toBe(String(cents));
        expect(bookingUpdates[0]?.price_eur).toBe(price);
        // One cent either way is not the price she was shown.
        bookingUpdates = [];
        for (const wrong of [cents - 1, cents + 1]) {
          const refused = await checkout({ expectedChargeCents: wrong });
          expect({ status: refused.status, code: refused.code }).toEqual({
            status: 409,
            code: "changed",
          });
        }
        expect(bookingUpdates).toEqual([]);
      } finally {
        delete TIERS["t-frac"];
      }
    });

    test("an ordinary checkout, with the column, accepts the key it was shown, and refuses one cent off", async () => {
      const w = world({
        tables: {
          bookings: [couponBooking({ coupon_id: null })],
          service_tiers: [
            {
              id: "t-1",
              service_id: "manual-therapies",
              price_eur: price,
              price_center_eur: 99,
            },
          ],
        },
      });
      const ok = await checkout({ expectedChargeCents: cents });
      expect(ok.status).toBe(200);
      expect(ok.sent?.DS_MERCHANT_AMOUNT).toBe(String(cents));
      expect(row(w).price_eur).toBe(price);
      const refused = await checkout({ expectedChargeCents: cents - 1 });
      expect({ status: refused.status, code: refused.code }).toEqual({
        status: 409,
        code: "changed",
      });
    });

    test("a coupon checkout accepts the matching key, and refuses one cent off before it reserves anything", async () => {
      const w = world({
        tables: {
          coupons: [couponA(FIXED(100))],
          service_tiers: [
            {
              id: "t-1",
              service_id: "manual-therapies",
              price_eur: price,
              price_center_eur: 99,
            },
          ],
        },
      });
      const charge = cents - 100;
      const refused = await checkout({ expectedChargeCents: charge + 1 });
      expect({ status: refused.status, code: refused.code }).toEqual({
        status: 409,
        code: "changed",
      });
      expect(w.reserved).toEqual([]);
      const ok = await checkout({ expectedChargeCents: charge });
      expect(ok.status).toBe(200);
      expect(ok.sent?.DS_MERCHANT_AMOUNT).toBe(String(charge));
      expect(row(w).price_eur).toBe(charge / 100);
      expect(w.reserved).toHaveLength(1);
    });
  });

  test("a coupon the online discount beats, on 19.99: the online price (17.99) is what she was shown, and it is accepted", async () => {
    const w = world({
      tables: {
        coupons: [couponA({ discount_type: "percent", discount_value: 5 })],
        app_settings: [
          {
            key: "payments",
            value: { depositPercent: 50, fullPaymentDiscountPercent: 10 },
          },
        ],
        service_tiers: [
          {
            id: "t-1",
            service_id: "manual-therapies",
            price_eur: 19.99,
            price_center_eur: 99,
          },
        ],
      },
    });
    const refused = await checkout({ expectedChargeCents: 1798 });
    expect({ status: refused.status, code: refused.code }).toEqual({
      status: 409,
      code: "changed",
    });
    expect(row(w).coupon_id).toBe(COUPON_A);
    const ok = await checkout({ expectedChargeCents: 1799 });
    expect(ok.status).toBe(200);
    expect(ok.sent?.DS_MERCHANT_AMOUNT).toBe("1799");
    expect(row(w)).toMatchObject({ price_eur: 17.99, coupon_id: null });
    expect(w.reserved).toEqual([]);
  });
});
