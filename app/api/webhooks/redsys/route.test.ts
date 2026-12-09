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
import crypto from "node:crypto";
import { NextRequest } from "next/server";

/**
 * The real Redsys webhook and the real provider (Redsys' public test key),
 * with the database, the payment handlers and the history replaced. Each
 * notification is signed the way Redsys signs it (3DES of the order with the
 * key, then HMAC-SHA256 of the parameters), so the route verifies it for real.
 *
 * What it pins: a refund or any other operation on a paid order changes
 * nothing, and a refusal never takes a paid booking to `failed`.
 */

const KEY = "sq7HjrUOBfKmC576ILgskD5srU870gJ7";
const ORDER = "790098209516";

function sign(order: string, params: string): string {
  const key = Buffer.from(KEY, "base64");
  const message = Buffer.from(order, "utf8");
  const padded = Buffer.concat([
    message,
    Buffer.alloc((8 - (message.length % 8)) % 8, 0),
  ]);
  const cipher = crypto.createCipheriv("des-ede3-cbc", key, Buffer.alloc(8, 0));
  cipher.setAutoPadding(false);
  const orderKey = Buffer.concat([cipher.update(padded), cipher.final()]);
  return crypto.createHmac("sha256", orderKey).update(params).digest("base64");
}

function notification(fields: Record<string, string>): NextRequest {
  const params = Buffer.from(
    JSON.stringify({
      Ds_Date: "14%2F07%2F2026",
      Ds_Hour: "10%3A00",
      Ds_Amount: "13000",
      Ds_Currency: "978",
      Ds_Order: ORDER,
      Ds_MerchantCode: "999008881",
      Ds_Terminal: "1",
      Ds_SecurePayment: "1",
      ...fields,
    }),
  ).toString("base64");
  const body = new URLSearchParams({
    Ds_SignatureVersion: "HMAC_SHA256_V1",
    Ds_MerchantParameters: params,
    Ds_Signature: sign(fields.Ds_Order ?? ORDER, params),
  }).toString();
  return new NextRequest("https://app.example.test/api/webhooks/redsys", {
    method: "POST",
    body,
    headers: { "content-type": "application/x-www-form-urlencoded" },
  });
}

type Write = { table: string; patch: unknown; ops: string[] };

let bookingRow: Record<string, unknown> | null = null;
/**
 * The booking that opened the notified order as an EARLIER checkout: found in
 * the history (`payment/checkout`), not by `stripe_session_id`.
 */
let earlierCheckout: string | null = null;
let bonusRow: Record<string, unknown> | null = null;
let giftRow: Record<string, unknown> | null = null;
/** The gift lookup fails (a database blip): PostgREST answers an error, it does not throw. */
let giftError: { code: string; message: string } | null = null;
/** The bonus lookup fails the same way. */
let bonusError: { code: string; message: string } | null = null;
/** What went to the office (the alarm), with its address. */
let officeMails: { to: string; subject: string; html: string }[] = [];
/** Every table the route asked about, in order: the lookups' order is pinned. */
let queried: string[] = [];
let writes: Write[] = [];
let paid: [string, number, string | undefined][] = [];
let bonusPaid: [string, number][] = [];
let giftPaid: [string, number][] = [];
let recorded: { summary?: string; event?: string }[] = [];

function chain(table: string): unknown {
  queried.push(table);
  const ops: string[] = [];
  let patch: unknown = null;
  const result = () => {
    if (patch !== null) {
      writes.push({ table, patch, ops });
      return { data: [{ id: "x" }], error: null };
    }
    if (table === "bookings") {
      const byOrder = ops.some((op) =>
        op.startsWith('eq(["stripe_session_id"'),
      );
      if (byOrder && earlierCheckout) return { data: null, error: null };
      return { data: bookingRow, error: null };
    }
    if (table === "booking_events") {
      return {
        data: earlierCheckout ? [{ booking_id: earlierCheckout }] : [],
        error: null,
      };
    }
    if (table === "bonus_orders") {
      return bonusError
        ? { data: null, error: bonusError }
        : { data: bonusRow, error: null };
    }
    if (table === "gift_cards") {
      return giftError
        ? { data: null, error: giftError }
        : { data: giftRow, error: null };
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
        return (p: unknown) => {
          patch = p;
          return proxy;
        };
      }
      return (...args: unknown[]) => {
        ops.push(`${String(prop)}(${JSON.stringify(args)})`);
        return proxy;
      };
    },
    apply: () => proxy,
  });
  return proxy;
}

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  bookingPaid: { ...(await import("@/services/booking-payments.service")) },
  bonusPaid: { ...(await import("@/services/bonus-payments.service")) },
  giftPaid: { ...(await import("@/services/gift-payments.service")) },
  record: { ...(await import("@/lib/booking-events/record")) },
  send: { ...(await import("@/emails/send")) },
};
const ENV = {
  REDSYS_MERCHANT_CODE: process.env.REDSYS_MERCHANT_CODE,
  REDSYS_SECRET_KEY: process.env.REDSYS_SECRET_KEY,
  REDSYS_ENVIRONMENT: process.env.REDSYS_ENVIRONMENT,
};

let POST: (r: NextRequest) => Promise<Response>;

beforeAll(async () => {
  process.env.REDSYS_MERCHANT_CODE = "999008881";
  // Redsys' published key for its test environment, not a secret.
  process.env.REDSYS_SECRET_KEY = KEY;
  process.env.REDSYS_ENVIRONMENT = "test";
  mock.module("@/lib/insforge-admin", () => ({
    getAdminClient: () => ({
      database: { from: (table: string) => chain(table) },
    }),
  }));
  mock.module("@/services/booking-payments.service", () => ({
    ...real.bookingPaid,
    handleBookingPaid: async (id: string, cents: number, order?: string) => {
      paid.push([id, cents, order]);
    },
  }));
  mock.module("@/services/bonus-payments.service", () => ({
    ...real.bonusPaid,
    handleBonusPaid: async (order: string, cents: number) => {
      bonusPaid.push([order, cents]);
    },
  }));
  mock.module("@/services/gift-payments.service", () => ({
    ...real.giftPaid,
    handleGiftPaid: async (order: string, cents: number) => {
      giftPaid.push([order, cents]);
    },
  }));
  mock.module("@/lib/booking-events/record", () => ({
    ...real.record,
    recordBookingEvent: async (e: { summary?: string; event?: string }) => {
      recorded.push(e);
    },
  }));
  mock.module("@/emails/send", () => ({
    ...real.send,
    officeAddress: async () => "office@example.test",
    sendEmail: async (mail: { to: string; subject: string; html: string }) => {
      officeMails.push({ to: mail.to, subject: mail.subject, html: mail.html });
      return { error: null, id: "e-1" };
    },
  }));
  ({ POST } = await import("./route"));
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/services/booking-payments.service", () => real.bookingPaid);
  mock.module("@/services/bonus-payments.service", () => real.bonusPaid);
  mock.module("@/services/gift-payments.service", () => real.giftPaid);
  mock.module("@/lib/booking-events/record", () => real.record);
  mock.module("@/emails/send", () => real.send);
  for (const [key, value] of Object.entries(ENV)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

beforeEach(() => {
  bookingRow = { id: "b-1", payment_status: "paid" };
  bonusRow = null;
  giftRow = null;
  giftError = null;
  bonusError = null;
  officeMails = [];
  queried = [];
  earlierCheckout = null;
  writes = [];
  paid = [];
  bonusPaid = [];
  giftPaid = [];
  recorded = [];
});

async function post(fields: Record<string, string>) {
  const res = await POST(notification(fields));
  return { status: res.status, body: await res.text() };
}

describe("POST /api/webhooks/redsys", () => {
  test("an authorised payment is handed to handleBookingPaid", async () => {
    bookingRow = { id: "b-1", payment_status: "pending" };
    const res = await post({ Ds_TransactionType: "0", Ds_Response: "0000" });
    expect(res).toEqual({ status: 200, body: "OK" });
    expect(paid).toEqual([["b-1", 13000, ORDER]]);
    expect(writes).toEqual([]);
  });

  test("a refund of the paid order (type 3, 0900) changes nothing and records no refusal", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const res = await post({ Ds_TransactionType: "3", Ds_Response: "0900" });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    expect(res).toEqual({ status: 200, body: "OK" });
    expect(writes).toEqual([]);
    expect(recorded).toEqual([]);
    expect(paid).toEqual([]);
  });

  test("a refund notice that does not state its type (0900) is ignored too", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    await post({ Ds_Response: "0900" });
    warn.mockRestore();
    expect(writes).toEqual([]);
    expect(recorded).toEqual([]);
  });

  test("a cancellation (0400) and a refund Redsys refused (0950) are ignored", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    await post({ Ds_TransactionType: "Q", Ds_Response: "0400" });
    await post({ Ds_TransactionType: "3", Ds_Response: "0950" });
    warn.mockRestore();
    expect(writes).toEqual([]);
    expect(recorded).toEqual([]);
  });

  test("a refused payment on an unpaid booking marks it failed and says so", async () => {
    bookingRow = { id: "b-1", payment_status: "pending" };
    await post({ Ds_TransactionType: "0", Ds_Response: "0190" });
    expect(writes).toHaveLength(1);
    expect(writes[0]!.table).toBe("bookings");
    expect(writes[0]!.patch).toEqual({ payment_status: "failed" });
    // Conditioned on the booking still having no money.
    expect(writes[0]!.ops.some((op) => op.startsWith("in("))).toBe(true);
    expect(recorded[0]?.summary).toBe("Pago rechazado por Redsys");
  });

  for (const status of ["paid", "deposit_paid", "refunded"]) {
    test(`a refusal never touches a booking that is ${status}`, async () => {
      bookingRow = { id: "b-1", payment_status: status };
      const warn = spyOn(console, "warn").mockImplementation(() => {});
      await post({ Ds_TransactionType: "0", Ds_Response: "0190" });
      warn.mockRestore();
      expect(writes).toEqual([]);
      expect(recorded).toEqual([]);
    });
  }

  test("a refund of a paid bonus changes nothing", async () => {
    bookingRow = null;
    bonusRow = { id: "o-1" };
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    await post({
      Ds_Order: "1234B5678901",
      Ds_TransactionType: "3",
      Ds_Response: "0900",
    });
    warn.mockRestore();
    expect(bonusPaid).toEqual([]);
    expect(writes).toEqual([]);
  });

  test("a payment on an EARLIER checkout of the booking (a second tab) still finds it, with its own order", async () => {
    earlierCheckout = "b-1";
    bookingRow = { id: "b-1", payment_status: "pending" };
    const res = await post({ Ds_TransactionType: "0", Ds_Response: "0000" });
    expect(res).toEqual({ status: 200, body: "OK" });
    expect(paid).toEqual([["b-1", 13000, ORDER]]);
  });

  test("a notification with a forged signature is refused", async () => {
    const req = notification({ Ds_TransactionType: "0", Ds_Response: "0000" });
    const body = new URLSearchParams(await req.text());
    body.set("Ds_Signature", sign("000000000000", "x"));
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(
      new NextRequest("https://app.example.test/api/webhooks/redsys", {
        method: "POST",
        body: body.toString(),
      }),
    );
    quiet.mockRestore();
    expect(await res.text()).toBe("KO");
    expect(paid).toEqual([]);
  });
});

describe("POST /api/webhooks/redsys: gift cards, the third case", () => {
  const GIFT_ORDER = "12345678G001";

  test("an order no booking and no bonus has is looked up as a gift, in that order, and handed to handleGiftPaid", async () => {
    bookingRow = null;
    giftRow = { id: "g-1" };
    const res = await post({
      Ds_Order: GIFT_ORDER,
      Ds_TransactionType: "0",
      Ds_Response: "0000",
      Ds_Amount: "7000",
    });
    expect(res).toEqual({ status: 200, body: "OK" });
    expect(giftPaid).toEqual([[GIFT_ORDER, 7000]]);
    expect(paid).toEqual([]);
    expect(bonusPaid).toEqual([]);
    expect(writes).toEqual([]);
    // The booking by order, the booking's history of orders, the bonus, and
    // only then the gift.
    expect(queried).toEqual([
      "bookings",
      "booking_events",
      "bonus_orders",
      "gift_cards",
    ]);
  });

  test("a gift lookup that errors is NOT an unknown order: PAYMENT NOT RECORDED is logged and the office is e-mailed, with the order and the amount only", async () => {
    // A database blip used to read as "unknown order", answered OK, and
    // Redsys does not notify it again: the money was lost in silence.
    bookingRow = null;
    giftError = {
      code: "57014",
      message: "canceling statement due to timeout",
    };
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const res = await post({
      Ds_Order: GIFT_ORDER,
      Ds_TransactionType: "0",
      Ds_Response: "0000",
      Ds_Amount: "7000",
    });
    const logged = JSON.stringify(quiet.mock.calls);
    quiet.mockRestore();
    // What Redsys is told does not change.
    expect(res).toEqual({ status: 200, body: "OK" });
    expect(logged).toContain("PAYMENT NOT RECORDED");
    expect(logged).toContain(GIFT_ORDER);
    expect(logged).toContain("7000 cents");
    expect(logged).not.toContain("no booking, bonus or gift for order");
    // One fixed e-mail to the office: the order and the amount, nothing else.
    expect(officeMails).toHaveLength(1);
    expect(officeMails[0]!.to).toBe("office@example.test");
    expect(officeMails[0]!.subject).toBe(
      `PAGO NO REGISTRADO: pedido ${GIFT_ORDER}`,
    );
    expect(officeMails[0]!.html).toContain(GIFT_ORDER);
    expect(officeMails[0]!.html).toMatch(/70,00\s€/);
    expect(officeMails[0]!.html).not.toContain("canceling statement");
    // Nothing is paid or written on a guess.
    expect(giftPaid).toEqual([]);
    expect(paid).toEqual([]);
    expect(bonusPaid).toEqual([]);
    expect(writes).toEqual([]);
  });

  test("an earlier lookup that errors (the bonus's) and nothing found is the same alarm", async () => {
    bookingRow = null;
    bonusError = { code: "08006", message: "connection failure" };
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const res = await post({
      Ds_Order: "1234B5678901",
      Ds_TransactionType: "0",
      Ds_Response: "0000",
      Ds_Amount: "45000",
    });
    const logged = JSON.stringify(quiet.mock.calls);
    quiet.mockRestore();
    expect(res).toEqual({ status: 200, body: "OK" });
    expect(logged).toContain("PAYMENT NOT RECORDED");
    expect(officeMails).toHaveLength(1);
    expect(officeMails[0]!.html).toContain("1234B5678901");
  });

  test("a REFUSAL whose lookup errors is logged, but no money was taken: no alarm e-mail", async () => {
    bookingRow = null;
    giftError = { code: "57014", message: "timeout" };
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const res = await post({
      Ds_Order: GIFT_ORDER,
      Ds_TransactionType: "0",
      Ds_Response: "0190",
    });
    const logged = JSON.stringify(quiet.mock.calls);
    quiet.mockRestore();
    expect(res).toEqual({ status: 200, body: "OK" });
    expect(logged).toContain("could not be matched");
    expect(logged).not.toContain("PAYMENT NOT RECORDED");
    expect(officeMails).toEqual([]);
    expect(writes).toEqual([]);
  });

  test("an alarm whose e-mail fails is still logged, and Redsys is still answered OK", async () => {
    bookingRow = null;
    giftError = { code: "57014", message: "timeout" };
    mock.module("@/emails/send", () => ({
      ...real.send,
      officeAddress: async () => {
        throw new Error("down");
      },
      sendEmail: async () => ({ error: null }),
    }));
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await post({
        Ds_Order: GIFT_ORDER,
        Ds_TransactionType: "0",
        Ds_Response: "0000",
        Ds_Amount: "7000",
      });
      expect(res).toEqual({ status: 200, body: "OK" });
      const logged = JSON.stringify(quiet.mock.calls);
      expect(logged).toContain("PAYMENT NOT RECORDED");
      expect(logged).toContain("the office could not be e-mailed");
    } finally {
      quiet.mockRestore();
      mock.module("@/emails/send", () => ({
        ...real.send,
        officeAddress: async () => "office@example.test",
        sendEmail: async (mail: {
          to: string;
          subject: string;
          html: string;
        }) => {
          officeMails.push({
            to: mail.to,
            subject: mail.subject,
            html: mail.html,
          });
          return { error: null, id: "e-1" };
        },
      }));
    }
  });

  test("a booking is found first and the gift table is never asked", async () => {
    bookingRow = { id: "b-1", payment_status: "pending" };
    giftRow = { id: "g-1" };
    await post({ Ds_TransactionType: "0", Ds_Response: "0000" });
    expect(paid).toEqual([["b-1", 13000, ORDER]]);
    expect(giftPaid).toEqual([]);
    expect(queried).not.toContain("gift_cards");
    expect(queried).not.toContain("bonus_orders");
  });

  test("a bonus is found before a gift: the bonus path still runs, unchanged", async () => {
    bookingRow = null;
    bonusRow = { id: "o-1" };
    giftRow = { id: "g-1" };
    await post({
      Ds_Order: "1234B5678901",
      Ds_TransactionType: "0",
      Ds_Response: "0000",
      Ds_Amount: "45000",
    });
    expect(bonusPaid).toEqual([["1234B5678901", 45000]]);
    expect(giftPaid).toEqual([]);
    expect(queried).not.toContain("gift_cards");
  });

  test("a refused payment only moves a PENDING gift to failed", async () => {
    bookingRow = null;
    giftRow = { id: "g-1" };
    await post({
      Ds_Order: GIFT_ORDER,
      Ds_TransactionType: "0",
      Ds_Response: "0190",
    });
    expect(giftPaid).toEqual([]);
    expect(writes).toHaveLength(1);
    expect(writes[0]!.table).toBe("gift_cards");
    expect(writes[0]!.patch).toMatchObject({ status: "failed" });
    expect(writes[0]!.ops).toContain(`eq(["redsys_order","${GIFT_ORDER}"])`);
    expect(writes[0]!.ops).toContain('eq(["status","pending"])');
  });

  test("a refund of a paid gift (type 3, 0900) changes nothing", async () => {
    bookingRow = null;
    giftRow = { id: "g-1" };
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    await post({
      Ds_Order: GIFT_ORDER,
      Ds_TransactionType: "3",
      Ds_Response: "0900",
    });
    warn.mockRestore();
    expect(giftPaid).toEqual([]);
    expect(writes).toEqual([]);
    expect(queried).toEqual([]);
  });

  test("an order nobody has is acknowledged and traced", async () => {
    bookingRow = null;
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const res = await post({
      Ds_Order: "99999999G999",
      Ds_TransactionType: "0",
      Ds_Response: "0000",
    });
    expect(quiet).toHaveBeenCalled();
    const logged = JSON.stringify(quiet.mock.calls);
    quiet.mockRestore();
    expect(res).toEqual({ status: 200, body: "OK" });
    expect(giftPaid).toEqual([]);
    expect(writes).toEqual([]);
    // Every lookup answered: a genuinely unknown order, not an alarm.
    expect(logged).toContain("no booking, bonus or gift for order");
    expect(logged).not.toContain("PAYMENT NOT RECORDED");
    expect(officeMails).toEqual([]);
  });

  test("the webhook never looks at whether gifts are on sale", async () => {
    const source = await Bun.file(
      new URL("./route.ts", import.meta.url).pathname,
    ).text();
    expect(source).not.toContain("giftsOnSale");
    expect(source).not.toContain("GIFTS_ON_SALE");
  });
});
