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
import { NextRequest } from "next/server";
import { chainDb, filters, has, type Respond } from "@/lib/campaigns/fake-db";

/**
 * The real gift checkout and the real Redsys provider (Redsys' public test
 * key), with the database and the switch replaced. What it pins: the switch
 * answers before the body or the database is touched; the price is the session
 * type's and nothing the body says; a price that is no longer the one the
 * buyer was shown is refused before anything is written; a session type that
 * cannot be given is refused; the order is written `pending` with the bank's number and a
 * snapshot of what was bought; a caller has a brake; and nothing of the two
 * people's personal data reaches a log.
 */

const KEY = "sq7HjrUOBfKmC576ILgskD5srU870gJ7";
const TIER = "6f1c2a4e-8d3b-4f5a-9c7e-1a2b3c4d5e6f";

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  switch: { ...(await import("@/lib/gifts/switch")) },
};
const ENV = {
  REDSYS_MERCHANT_CODE: process.env.REDSYS_MERCHANT_CODE,
  REDSYS_SECRET_KEY: process.env.REDSYS_SECRET_KEY,
  REDSYS_ENVIRONMENT: process.env.REDSYS_ENVIRONMENT,
  NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
};

type Tier = {
  id: string;
  service_id: string;
  label: string;
  duration_minutes: number;
  price_eur: number;
  price_center_eur: number | null;
  active: boolean;
  sort_order: number;
};

let onSale = true;
let tiers: Tier[] = [];
let failTierRead = false;
/** The answers the next inserts get; empty means success. */
let insertErrors: unknown[] = [];
let inserted: Record<string, unknown>[] = [];
let updates: { table: string; patch: unknown }[] = [];
let touched = 0;

/** The switches of what can be given; null while nobody has chosen. */
let giftable: Record<string, boolean> | null = null;
let failChoiceRead = false;
const choiceOf = (switches: Record<string, boolean>) => ({
  giftable: switches,
  featured: [null, null, null],
});

const respond: Respond = (table, chain) => {
  touched += 1;
  if (table === "service_settings") {
    return {
      data: { id: String(filters(chain).id), active: true, visible: true },
      error: null,
    };
  }
  if (table === "app_settings") {
    if (failChoiceRead) return { data: null, error: { message: "boom" } };
    return { data: giftable && { value: choiceOf(giftable) }, error: null };
  }
  if (table === "service_tiers") {
    if (failTierRead) return { data: null, error: { message: "boom" } };
    const f = filters(chain);
    if (has(chain, "maybeSingle")) {
      const row = tiers.find((t) => t.id === f.id);
      return {
        data: row ? { id: row.id, service_id: row.service_id } : null,
        error: null,
      };
    }
    return {
      data: tiers.filter((t) => t.service_id === f.service_id),
      error: null,
    };
  }
  if (table === "gift_cards") {
    const insert = chain.find((step) => step.name === "insert");
    if (insert) {
      const error = insertErrors.shift();
      if (error) return { data: null, error };
      const [row] = insert.args[0] as Record<string, unknown>[];
      inserted.push(row!);
      return { data: { id: "card-1" }, error: null };
    }
    const update = chain.find((step) => step.name === "update");
    if (update) {
      updates.push({ table, patch: update.args[0] });
      return { data: [{ id: "card-1" }], error: null };
    }
  }
  throw new Error(`unexpected ${table}`);
};

let POST: (req: NextRequest) => Promise<Response>;

beforeAll(async () => {
  process.env.REDSYS_MERCHANT_CODE = "999008881";
  // Redsys' published key for its test environment, not a secret.
  process.env.REDSYS_SECRET_KEY = KEY;
  process.env.REDSYS_ENVIRONMENT = "test";
  process.env.NEXT_PUBLIC_APP_URL = "https://app.example.test";
  mock.module("@/lib/insforge-admin", () => ({
    getAdminClient: () => ({ database: chainDb(respond).db }),
  }));
  mock.module("@/lib/gifts/switch", () => ({
    ...real.switch,
    giftsOnSale: () => onSale,
  }));
  ({ POST } = await import("./route"));
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/lib/gifts/switch", () => real.switch);
  for (const [key, value] of Object.entries(ENV)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

beforeEach(() => {
  onSale = true;
  failTierRead = false;
  failChoiceRead = false;
  giftable = null;
  insertErrors = [];
  inserted = [];
  updates = [];
  touched = 0;
  tiers = [
    {
      id: TIER,
      service_id: "manual-therapies",
      label: "Espira",
      duration_minutes: 30,
      price_eur: 70,
      price_center_eur: null,
      active: true,
      sort_order: 0,
    },
  ];
});

const purchase = {
  tierId: TIER,
  senderName: "Ana Remitente",
  senderEmail: "Ana@Example.test",
  recipientName: "Lucía Destinataria",
  recipientEmail: "Lucia@Example.test",
  message: "Para ti, con cariño",
  deliverOn: null,
  locale: "es",
  // What the page showed: 70 €.
  expectedPriceCents: 7000,
};

let nextCaller = 0;
function request(
  body: unknown,
  headers: Record<string, string> = {},
): NextRequest {
  nextCaller += 1;
  return new NextRequest("https://app.example.test/api/checkout/gift-session", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      // A caller of its own for every test, so the brake of one is not the
      // next one's.
      "x-forwarded-for": `203.0.113.${nextCaller}`,
      ...headers,
    },
  });
}

const paramsOf = (form: { Ds_MerchantParameters: string }) =>
  JSON.parse(Buffer.from(form.Ds_MerchantParameters, "base64").toString());

describe("POST /api/checkout/gift-session", () => {
  test("while the switch is off it answers 404 before the body or the database", async () => {
    onSale = false;
    const res = await POST(request("this is not even json"));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "gifts_not_on_sale" });
    expect(touched).toBe(0);
    expect(inserted).toEqual([]);
  });

  test("a body that is not JSON, or not exactly a purchase, is invalid", async () => {
    for (const body of [
      "{not json",
      "[]",
      {},
      { ...purchase, priceCents: 1 },
      { ...purchase, status: "paid" },
      // The price she was shown is required, whole cents and positive.
      { ...purchase, expectedPriceCents: undefined },
      { ...purchase, expectedPriceCents: null },
      { ...purchase, expectedPriceCents: 0 },
      { ...purchase, expectedPriceCents: -7000 },
      { ...purchase, expectedPriceCents: 70.5 },
      { ...purchase, expectedPriceCents: "7000" },
      { ...purchase, tierId: "nope" },
      { ...purchase, senderEmail: "x" },
      { ...purchase, message: "<b>hi</b>" },
      { ...purchase, deliverOn: "2020-01-01" },
    ]) {
      const res = await POST(request(body));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid" });
    }
    expect(inserted).toEqual([]);
  });

  test("a session type that cannot be given is refused and nothing is written", async () => {
    const active = tiers[0]!;
    for (const unavailable of [
      [{ ...active, active: false }],
      [],
      [{ ...active, service_id: "intravenous-therapy" }],
    ]) {
      tiers = unavailable;
      const res = await POST(request(purchase));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "not_giftable" });
    }
    expect(inserted).toEqual([]);
  });

  test("a treatment an administrator switched off for gifts is refused, even by an open page", async () => {
    giftable = { [TIER]: false };
    const res = await POST(request(purchase));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "not_giftable" });
    expect(inserted).toEqual([]);
  });

  test("an IV protocol is sold only once it is switched on, at its own price", async () => {
    tiers = [
      {
        ...tiers[0]!,
        service_id: "intravenous-therapy",
        label: "Power Drip",
        price_eur: 200,
      },
    ];
    const buy = { ...purchase, expectedPriceCents: 20000 };
    expect((await POST(request(buy))).status).toBe(400);
    giftable = { [TIER]: true };
    const res = await POST(request(buy));
    expect(res.status).toBe(200);
    expect(paramsOf(await res.json()).DS_MERCHANT_AMOUNT).toBe("20000");
    expect(inserted).toHaveLength(1);
  });

  test("a choice that cannot be read starts no payment: it may be switched off", async () => {
    failChoiceRead = true;
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(request(purchase));
    quiet.mockRestore();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "order_failed" });
    expect(inserted).toEqual([]);
  });

  test("a database that cannot be read starts no payment", async () => {
    failTierRead = true;
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(request(purchase));
    quiet.mockRestore();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "order_failed" });
    expect(inserted).toEqual([]);
  });

  test("answers the Redsys form and nothing else, charging the session type's price", async () => {
    const res = await POST(request(purchase));
    expect(res.status).toBe(200);
    const form = await res.json();
    expect(Object.keys(form).sort()).toEqual([
      "Ds_MerchantParameters",
      "Ds_Signature",
      "Ds_SignatureVersion",
      "formUrl",
      "orderId",
    ]);
    const params = paramsOf(form);
    expect(params.DS_MERCHANT_AMOUNT).toBe("7000");
    expect(params.DS_MERCHANT_ORDER).toBe(form.orderId);
    expect(form.orderId).toMatch(/^\d{8}G\d{3}$/);
    expect(params.DS_MERCHANT_PRODUCTDESCRIPTION).toBe(
      "Tarjeta regalo - Espira",
    );
    expect(params.DS_MERCHANT_URLOK).toBe(
      "https://app.example.test/es/regalos?gift=thanks",
    );
    expect(params.DS_MERCHANT_URLKO).toBe(
      "https://app.example.test/es/regalos?gift=cancelled",
    );
    expect(params.DS_MERCHANT_MERCHANTURL).toBe(
      "https://app.example.test/api/webhooks/redsys",
    );
    // No order echo: nothing of the purchase comes back.
    expect(JSON.stringify(form)).not.toContain("Lucía");
  });

  test("the English page and description", async () => {
    const res = await POST(request({ ...purchase, locale: "en" }));
    const params = paramsOf(await res.json());
    expect(params.DS_MERCHANT_PRODUCTDESCRIPTION).toBe("Gift card - Espira");
    expect(params.DS_MERCHANT_URLOK).toBe(
      "https://app.example.test/gifts?gift=thanks",
    );
  });

  test("the centre's price wins over the web's, and the body's cannot override it", async () => {
    tiers = [{ ...tiers[0]!, price_center_eur: 65 }];
    // The page showed the centre's price, 65 €.
    const res = await POST(request({ ...purchase, expectedPriceCents: 6500 }));
    expect(paramsOf(await res.json()).DS_MERCHANT_AMOUNT).toBe("6500");
    expect(inserted[0]!.price_cents).toBe(6500);
  });

  test("a price that is no longer the one she was shown opens no payment and writes nothing", async () => {
    // She saw 70 €; Settings has since made it 80 €.
    tiers = [{ ...tiers[0]!, price_eur: 80 }];
    const res = await POST(request(purchase));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "price_changed" });
    expect(inserted).toEqual([]);
    expect(updates).toEqual([]);
  });

  test("a lower price than the one she saw is refused too, never charged quietly", async () => {
    tiers = [{ ...tiers[0]!, price_eur: 60 }];
    const res = await POST(request(purchase));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "price_changed" });
    expect(inserted).toEqual([]);
  });

  test("after a reload she is shown the new price and it is charged", async () => {
    tiers = [{ ...tiers[0]!, price_eur: 80 }];
    expect((await POST(request(purchase))).status).toBe(409);
    const again = await POST(
      request({ ...purchase, expectedPriceCents: 8000 }),
    );
    expect(again.status).toBe(200);
    expect(paramsOf(await again.json()).DS_MERCHANT_AMOUNT).toBe("8000");
    expect(inserted).toHaveLength(1);
    expect(inserted[0]!.price_cents).toBe(8000);
  });

  test("a session type that cannot be given answers not_giftable, not a price change", async () => {
    tiers = [{ ...tiers[0]!, active: false, price_eur: 80 }];
    const res = await POST(request(purchase));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "not_giftable" });
  });

  test("writes the order pending, with the bank's number and a snapshot", async () => {
    const res = await POST(request({ ...purchase, deliverOn: null }));
    const form = await res.json();
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toEqual({
      status: "pending",
      tier_id: TIER,
      service_id: "manual-therapies",
      treatment_name: "Espira",
      treatment_minutes: 30,
      price_cents: 7000,
      sender_name: "Ana Remitente",
      sender_email: "ana@example.test",
      recipient_name: "Lucía Destinataria",
      recipient_email: "lucia@example.test",
      message: "Para ti, con cariño",
      deliver_on: null,
      locale: "es",
      redsys_order: form.orderId,
    });
  });

  test("no dedication is stored as null", async () => {
    const { message: _message, ...noMessage } = purchase;
    void _message;
    await POST(request(noMessage));
    await POST(request({ ...purchase, message: "" }));
    expect(inserted.map((row) => row.message)).toEqual([null, null]);
  });

  test("a clash of order numbers is retried with another number", async () => {
    insertErrors = [{ code: "23505", message: "duplicate" }];
    const res = await POST(request(purchase));
    expect(res.status).toBe(200);
    expect(inserted).toHaveLength(1);
  });

  test("any other failure to write the order starts no payment, and logs no personal data", async () => {
    insertErrors = [{ code: "42P01", message: "relation does not exist" }];
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(request(purchase));
    const logged = JSON.stringify(quiet.mock.calls);
    quiet.mockRestore();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "order_failed" });
    for (const personal of [
      "Ana",
      "Lucía",
      "example.test",
      "cariño",
      "Remitente",
    ]) {
      expect(logged).not.toContain(personal);
    }
  });

  test("a caller has ten orders in ten minutes, then a 429; another caller is not held", async () => {
    const caller = { "x-forwarded-for": "198.51.100.7" };
    for (let i = 0; i < 10; i++) {
      expect((await POST(request(purchase, caller))).status).toBe(200);
    }
    const res = await POST(request(purchase, caller));
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "rate_limited" });
    expect((await POST(request(purchase))).status).toBe(200);
  });

  test("the brake is per caller, never per address: the same address from other callers goes through", async () => {
    for (let i = 0; i < 12; i++) {
      expect(
        (
          await POST(
            request(purchase, { "x-forwarded-for": `192.0.2.${100 + i}` }),
          )
        ).status,
      ).toBe(200);
    }
  });

  test("Redsys not configured is a 500 and writes nothing", async () => {
    const saved = process.env.REDSYS_SECRET_KEY;
    delete process.env.REDSYS_SECRET_KEY;
    try {
      const res = await POST(request(purchase));
      expect(res.status).toBe(500);
      expect(inserted).toEqual([]);
    } finally {
      process.env.REDSYS_SECRET_KEY = saved;
    }
  });
});
