import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { NextRequest } from "next/server";
import { manualTherapyTreatments } from "@/data/services-data";
import { bonusRouteForTier } from "@/lib/bonuses/routes";
import { installHarness, type Harness } from "@/lib/testing/harness";

/**
 * The real checkout of a voucher bought on the site, with the database
 * replaced. Nothing reaches the bank: the route only builds and signs the form.
 */

const PLAN = "00000000-0000-4000-8000-0000000000aa";
/** A session type that has a payment page. */
const LABEL = manualTherapyTreatments
  .map((t) => (t as { title?: string }).title ?? t.id)
  .concat(manualTherapyTreatments.map((t) => t.id.replaceAll("-", " ")))
  .find((label) => bonusRouteForTier(label))!;

const ENV = {
  REDSYS_MERCHANT_CODE: "999008881",
  REDSYS_SECRET_KEY: "sq7HjrUOBfKmC576ILgskD5srU870gJ7",
  REDSYS_ENVIRONMENT: "test",
  NEXT_PUBLIC_APP_URL: "https://shop.example.test",
};
const before = Object.fromEntries(
  Object.keys(ENV).map((k) => [k, process.env[k]]),
);

let h: Harness;
let POST: typeof import("./route").POST;

beforeAll(async () => {
  Object.assign(process.env, ENV);
  h = await installHarness("bonus-session");
  ({ POST } = await import("./route"));
});

afterAll(() => {
  h.restore();
  for (const [key, value] of Object.entries(before)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

beforeEach(() => {
  h.reset({
    bonus_plans: [
      {
        id: PLAN,
        tier_id: "tier-1",
        sessions: 5,
        price_eur: "300.00",
        validity_days: 180,
        active: true,
      },
    ],
    service_tiers: [
      { id: "tier-1", label: LABEL, active: true, bookable: true },
    ],
    service_settings: [{ id: "manual-therapies", active: true, visible: true }],
  });
});

const body = (extra: Record<string, unknown> = {}) => ({
  planId: PLAN,
  firstName: "Ana",
  lastName: "García",
  email: "Ana@Example.test",
  phone: "+34600111222",
  consent: true,
  locale: "es",
  ...extra,
});

const call = (payload: unknown) =>
  POST(
    new NextRequest("https://shop.example.test/api/checkout/bonus-session", {
      method: "POST",
      body: typeof payload === "string" ? payload : JSON.stringify(payload),
    }),
  );

const amountOf = (merchantParameters: string) =>
  (
    JSON.parse(
      Buffer.from(merchantParameters, "base64").toString("utf8"),
    ) as Record<string, string>
  ).DS_MERCHANT_AMOUNT;

describe("POST /api/checkout/bonus-session", () => {
  test("the price, the sessions and the validity are the database's, whatever the browser sends", async () => {
    const res = await call(
      body({ price: 1, priceEur: 1, sessions: 99, validityDays: 9999 }),
    );
    expect(res.status).toBe(200);
    const form = await res.json();
    expect(amountOf(form.Ds_MerchantParameters)).toBe("30000");
    const [order] = h.rows("bonus_orders");
    expect(order).toMatchObject({
      price_eur: 300,
      sessions: 5,
      validity_days: 180,
      status: "pending",
      email: "ana@example.test",
      redsys_order: form.orderId,
    });
    // A voucher's order number can never be a booking's.
    expect(form.orderId).toContain("B");
  });

  const notForSale: [string, () => void][] = [
    ["the plan is off", () => (h.rows("bonus_plans")[0]!.active = false)],
    ["the plan does not exist", () => h.rows("bonus_plans").splice(0)],
    [
      "the session type is off",
      () => (h.rows("service_tiers")[0]!.active = false),
    ],
    [
      "the session type cannot be booked online",
      () => (h.rows("service_tiers")[0]!.bookable = false),
    ],
    [
      "its treatment has no payment page",
      () => (h.rows("service_tiers")[0]!.label = "No such treatment"),
    ],
    [
      "the service cannot be booked",
      () => (h.rows("service_settings")[0]!.active = false),
    ],
    [
      "the service is off the site",
      () => (h.rows("service_settings")[0]!.visible = false),
    ],
    [
      "the service's switches cannot be read",
      () => (h.state.fail = (table) => table === "service_settings"),
    ],
  ];
  for (const [when, arrange] of notForSale) {
    test(`sells nothing and writes nothing when ${when}`, async () => {
      arrange();
      const res = await call(body());
      expect(res.status).toBe(404);
      expect(h.state.writes).toEqual([]);
    });
  }

  test("a plan with no price is refused", async () => {
    h.rows("bonus_plans")[0]!.price_eur = 0;
    expect((await call(body())).status).toBe(400);
    expect(h.state.writes).toEqual([]);
  });

  test("a body that is not an order is refused before anything is read", async () => {
    for (const bad of [
      "{",
      body({ consent: false }),
      body({ planId: "1" }),
      body({ email: "no" }),
    ]) {
      expect((await call(bad)).status).toBe(400);
    }
    expect(h.state.writes).toEqual([]);
  });

  test("an order that cannot be stored gives no payment form", async () => {
    h.state.fail = (table, kind) =>
      table === "bonus_orders" && kind === "insert";
    const res = await call(body());
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Order failed" });
  });

  test("an order whose bank number cannot be stored gives no payment form: the bank could never be matched", async () => {
    let updates = 0;
    h.state.fail = (table, kind) =>
      table === "bonus_orders" && kind === "update" && ++updates === 1;
    const res = await call(body());
    expect(res.status).toBe(500);
    expect((await res.json()).Ds_Signature).toBeUndefined();
    expect(h.rows("bonus_orders")[0]!.status).toBe("failed");
  });
});
