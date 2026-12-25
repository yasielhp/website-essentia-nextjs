import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { installHarness, type Harness } from "@/lib/testing/harness";

/** The team's side of vouchers: the real actions, the database replaced. */

const CONTACT = "00000000-0000-4000-8000-0000000000c1";
const PLAN = "00000000-0000-4000-8000-0000000000aa";
const TIER = "00000000-0000-4000-8000-0000000000bb";

let h: Harness;
let bonuses: typeof import("./bonuses");
const realRecord = {
  ...(await import("@/lib/booking-events/record")),
};

beforeAll(async () => {
  h = await installHarness("bonuses");
  mock.module("@/lib/booking-events/record", () => ({
    ...realRecord,
    recordBookingEvent: async () => {},
  }));
  bonuses = await import("./bonuses");
});

afterAll(() => {
  h.restore();
  mock.module("@/lib/booking-events/record", () => realRecord);
});

beforeEach(() => {
  for (const who of ["admin", "staff", "partner", "contact"] as const)
    h.as(who);
  h.reset({
    bonus_plans: [
      {
        id: PLAN,
        tier_id: TIER,
        sessions: 5,
        price_eur: "300",
        validity_days: 180,
        active: true,
      },
    ],
    // Nothing links this client to the partner.
    contacts: [{ id: CONTACT, email: "ana@example.test" }],
    bookings: [],
    contact_bonuses: [
      {
        id: "bonus-1",
        contact_id: CONTACT,
        tier_id: TIER,
        sessions_total: 5,
        price_eur: "300",
        paid_method: "cash",
        purchased_at: "2026-12-01",
        created_at: "2026-12-01T10:00:00Z",
        contacts: {
          first_name: "Ana",
          last_name: "García",
          email: "ana@example.test",
        },
      },
    ],
  });
});

const plan = {
  tierId: TIER,
  sessions: 10,
  priceEur: 500,
  validityDays: 365,
  active: true,
};
const sale = { contactId: CONTACT, planId: PLAN, paidMethod: "cash" as const };
const tokenOf = (who: "admin" | "staff" | "partner" | "contact") =>
  h.as(who).token;

describe("voucher plans", () => {
  test("only an administrator writes one", async () => {
    for (const token of [
      null,
      tokenOf("contact"),
      tokenOf("partner"),
      tokenOf("staff"),
    ]) {
      expect(await bonuses.upsertBonusPlan(token, plan)).toEqual({
        error: "forbidden",
      });
    }
    expect(h.state.writes).toEqual([]);
    expect(await bonuses.upsertBonusPlan(tokenOf("admin"), plan)).toEqual({
      error: null,
    });
    expect(h.rows("bonus_plans")).toHaveLength(2);
  });

  test("an outsider reads none", async () => {
    expect(await bonuses.fetchBonusPlans(null)).toEqual([]);
    expect(await bonuses.fetchBonusPlans(tokenOf("contact"))).toEqual([]);
    expect(await bonuses.fetchBonusPlans(tokenOf("staff"))).toHaveLength(1);
  });
});

describe("selling a voucher at the desk", () => {
  test("an outsider cannot, and nothing is written", async () => {
    for (const token of [null, tokenOf("contact")]) {
      expect(await bonuses.grantContactBonus(token, sale)).toEqual({
        error: "forbidden",
      });
      expect(await bonuses.deleteContactBonus(token, "bonus-1")).toEqual({
        error: "forbidden",
      });
    }
    expect(h.state.writes).toEqual([]);
  });

  test("the price, sessions and expiry are the plan's", async () => {
    const res = await bonuses.grantContactBonus(tokenOf("staff"), {
      ...sale,
      price: 1,
    } as never);
    expect(res).toEqual({ error: null });
    expect(h.rows("contact_bonuses")[1]).toMatchObject({
      contact_id: CONTACT,
      sessions_total: 5,
      price_eur: 300,
      paid_method: "cash",
      created_by: h.as("staff").id,
    });
  });

  test("a plan that is off, or a way of paying that is not one, sells nothing", async () => {
    expect(
      await bonuses.grantContactBonus(tokenOf("staff"), {
        ...sale,
        paidMethod: "online" as never,
      }),
    ).toEqual({ error: "invalid" });
    h.rows("bonus_plans")[0]!.active = false;
    expect(await bonuses.grantContactBonus(tokenOf("staff"), sale)).toEqual({
      error: "plan_unavailable",
    });
    expect(h.state.writes).toEqual([]);
  });

  test("an unused one added by mistake can be removed; one used or paid online cannot", async () => {
    h.state.tables.bookings = [{ id: "b-1", bonus_id: "bonus-1" }];
    expect(
      await bonuses.deleteContactBonus(tokenOf("admin"), "bonus-1"),
    ).toEqual({ error: "in_use" });
    h.state.tables.bookings = [];
    h.rows("contact_bonuses")[0]!.paid_method = "online";
    expect(
      await bonuses.deleteContactBonus(tokenOf("admin"), "bonus-1"),
    ).toEqual({ error: "paid_online" });
    expect(h.state.writes).toEqual([]);
    h.rows("contact_bonuses")[0]!.paid_method = "cash";
    expect(
      await bonuses.deleteContactBonus(tokenOf("admin"), "bonus-1"),
    ).toEqual({ error: null });
    expect(h.rows("contact_bonuses")).toEqual([]);
  });
});

/**
 * A partner is held to her own clients (`contactAccess`, which
 * `fetchContactBonuses` obeys). These actions of `app/actions/bonuses.ts` ask it too.
 */
describe("a partner and a client who is not hers", () => {
  test("she does not see that client's vouchers", async () => {
    expect(
      await bonuses.fetchContactBonuses(tokenOf("partner"), CONTACT),
    ).toEqual([]);
  });

  test("she cannot sell that client a voucher", async () => {
    await bonuses.grantContactBonus(tokenOf("partner"), sale);
    expect(h.state.writes).toEqual([]);
  });

  test("she cannot delete that client's voucher", async () => {
    await bonuses.deleteContactBonus(tokenOf("partner"), "bonus-1");
    expect(h.rows("contact_bonuses")).toHaveLength(1);
  });
});
