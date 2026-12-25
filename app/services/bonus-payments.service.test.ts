import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { installHarness, type Harness } from "@/lib/testing/harness";

/**
 * The money of a voucher bought on the site: the bank's notification turns a
 * pending order into a voucher, once, and only for the whole price. The real
 * function, with the database and the mailer replaced.
 */

let h: Harness;
let handleBonusPaid: typeof import("./bonus-payments.service").handleBonusPaid;

beforeAll(async () => {
  h = await installHarness("bonus-payments");
  ({ handleBonusPaid } = await import("./bonus-payments.service"));
});

afterAll(() => h.restore());

beforeEach(() => {
  h.reset({
    bonus_orders: [
      {
        id: "order-1",
        redsys_order: "12345678B001",
        tier_id: "tier-1",
        plan_id: "plan-1",
        sessions: 5,
        price_eur: "300.00",
        validity_days: 180,
        first_name: "Ana",
        last_name: "García",
        email: "ana@example.test",
        phone: "+34600111222",
        preferred_language: "es",
        status: "pending",
      },
    ],
    service_tiers: [{ id: "tier-1", label: "Drenaje" }],
  });
});

const order = () => h.rows("bonus_orders")[0]!;
const paid = (cents = 30_000) => handleBonusPaid("12345678B001", cents);

describe("a paid voucher order", () => {
  test("makes one voucher on the buyer's file and writes to her", async () => {
    await paid();
    expect(order().status).toBe("paid");
    expect(h.rows("contact_bonuses")).toHaveLength(1);
    expect(h.rows("contact_bonuses")[0]).toMatchObject({
      tier_id: "tier-1",
      sessions_total: 5,
      price_eur: 300,
      paid_method: "online",
    });
    expect(h.sent.map((m) => m.to)).toEqual(["ana@example.test"]);
  });

  test("notified twice it still makes one voucher and one e-mail", async () => {
    await paid();
    await paid();
    expect(h.rows("contact_bonuses")).toHaveLength(1);
    expect(h.sent).toHaveLength(1);
  });

  for (const cents of [100, 29_999, 30_001, Number.NaN]) {
    test(`${cents} cents against 300 EUR gives no voucher`, async () => {
      await paid(cents);
      expect(h.rows("contact_bonuses")).toHaveLength(0);
      expect(order().status).toBe("failed");
      expect(h.sent).toHaveLength(0);
    });
  }

  test("a voucher that cannot be written releases the order and throws, so Redsys is told to try again", async () => {
    h.state.fail = (table, kind) =>
      table === "contact_bonuses" && kind === "insert";
    await expect(paid()).rejects.toThrow();
    expect(order().status).toBe("pending");
    expect(h.sent).toHaveLength(0);

    h.state.fail = null;
    await paid();
    expect(h.rows("contact_bonuses")).toHaveLength(1);
  });

  // FALLO: `app/services/bonus-payments.service.ts` ignores the error of the
  // read (line 55) and of the claim (line 85). A database that does not answer
  // looks like "no order" / "somebody else claimed it": the function returns,
  // the webhook answers OK, Redsys does not retry and nobody is told. The
  // client has paid and has no voucher. It should throw.
  test.failing(
    "a database that cannot be read is not 'no such order': it throws",
    async () => {
      h.state.fail = (table, kind) =>
        table === "bonus_orders" && kind === "select";
      await expect(paid()).rejects.toThrow();
    },
  );

  test.failing(
    "a claim the database refuses is not somebody else's: it throws",
    async () => {
      h.state.fail = (table, kind) =>
        table === "bonus_orders" && kind === "update";
      await expect(paid()).rejects.toThrow();
    },
  );
});
