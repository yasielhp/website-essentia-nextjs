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

/** A booking on `bonus-1`, as the balance reads it. */
const onBonus = (id: string, status: string, extra = {}) => ({
  id,
  bonus_id: "bonus-1",
  status,
  date: "2027-01-10",
  time: "10:00",
  ...extra,
});

describe("changing, voiding and deleting a sold voucher", () => {
  const change = { bonusId: "bonus-1", sessionsTotal: 8 };
  const stored = () => h.rows("contact_bonuses")[0]!;

  test("never a partner's, not even for her own client", async () => {
    h.state.tables.bookings = [
      { id: "b-1", contact_id: CONTACT, partner_id: h.as("partner").id },
    ];
    for (const token of [null, tokenOf("contact"), tokenOf("partner")]) {
      expect(await bonuses.updateContactBonus(token, change)).toEqual({
        error: "forbidden",
      });
      expect(
        await bonuses.voidContactBonus(token, { bonusId: "bonus-1" }),
      ).toEqual({ error: "forbidden" });
      expect(await bonuses.deleteContactBonus(token, "bonus-1")).toEqual({
        error: "forbidden",
      });
    }
    expect(h.state.writes).toEqual([]);
  });

  test("the sessions, last day and notes change; nothing else is taken", async () => {
    expect(
      await bonuses.updateContactBonus(tokenOf("staff"), {
        ...change,
        expiresAt: "2027-06-30",
        notes: "  Ampliado  ",
      }),
    ).toEqual({ error: null });
    expect(stored()).toMatchObject({
      sessions_total: 8,
      expires_at: "2027-06-30",
      notes: "Ampliado",
      price_eur: "300",
      paid_method: "cash",
    });
    for (const bad of [
      { bonusId: "bonus-1" },
      { ...change, sessionsTotal: 0 },
      { ...change, sessionsTotal: 51 },
      { ...change, expiresAt: "2027-02-30" },
      { ...change, price: 1 },
    ]) {
      expect(
        await bonuses.updateContactBonus(tokenOf("admin"), bad as never),
      ).toEqual({ error: "invalid" });
    }
    expect(
      await bonuses.updateContactBonus(tokenOf("admin"), {
        bonusId: "bonus-1",
        expiresAt: "2026-11-30",
      }),
    ).toEqual({ error: "before_purchase" });
  });

  test("never fewer sessions than the used ones, lost ones included", async () => {
    h.state.tables.bookings = [
      onBonus("b-1", "completed"),
      onBonus("b-2", "confirmed"),
      onBonus("b-3", "cancelled"),
      onBonus("b-4", "cancelled"),
    ];
    h.state.tables.booking_events = [
      {
        booking_id: "b-3",
        event: "bonus_lost",
        created_at: "2026-12-20T10:00:00Z",
      },
    ];
    expect(
      await bonuses.updateContactBonus(tokenOf("admin"), {
        ...change,
        sessionsTotal: 2,
      }),
    ).toEqual({ error: "below_used" });
    expect(h.state.writes).toEqual([]);
    expect(
      await bonuses.updateContactBonus(tokenOf("admin"), {
        ...change,
        sessionsTotal: 3,
      }),
    ).toEqual({ error: null });
  });

  test("a session drawn while it is being cut down puts the total back", async () => {
    h.state.tables.bookings = [onBonus("b-1", "confirmed")];
    // The second booking arrives right after the total is written.
    h.state.fail = (table, kind) => {
      if (table === "contact_bonuses" && kind === "update") {
        h.state.fail = null;
        h.state.tables.bookings!.push(onBonus("b-2", "confirmed"));
      }
      return false;
    };
    expect(
      await bonuses.updateContactBonus(tokenOf("admin"), {
        ...change,
        sessionsTotal: 1,
      }),
    ).toEqual({ error: "below_used" });
    expect(stored().sessions_total).toBe(5);
  });

  test("a count that cannot be made lowers nothing", async () => {
    h.state.fail = (table) => table === "bookings";
    expect(
      await bonuses.updateContactBonus(tokenOf("admin"), {
        ...change,
        sessionsTotal: 1,
      }),
    ).toEqual({ error: "failed" });
    expect(stored().sessions_total).toBe(5);
  });

  test("voided once: it keeps its bookings and nothing more is drawn", async () => {
    const booking = "00000000-0000-4000-8000-0000000000d1";
    const bonus = "00000000-0000-4000-8000-0000000000e1";
    Object.assign(stored(), {
      id: bonus,
      expires_at: "2099-01-01",
      voided_at: null,
    });
    h.state.tables.bookings = [
      {
        id: "b-1",
        bonus_id: bonus,
        status: "confirmed",
        date: "2099-01-01",
        time: "10:00",
      },
      {
        id: booking,
        contact_id: CONTACT,
        tier_id: TIER,
        bonus_id: null,
        status: "confirmed",
        amount_paid_eur: 0,
      },
    ];
    const voided = { bonusId: bonus, reason: "Devuelto" };
    expect(await bonuses.voidContactBonus(tokenOf("staff"), voided)).toEqual({
      error: null,
    });
    expect(await bonuses.voidContactBonus(tokenOf("admin"), voided)).toEqual({
      error: null,
    });
    expect(h.state.writes).toHaveLength(1);
    expect(stored()).toMatchObject({
      voided_by: h.as("staff").id,
      void_reason: "Devuelto",
    });
    const [listed] = await bonuses.fetchContactBonuses(
      tokenOf("partner"),
      CONTACT,
    );
    expect(listed).toBeUndefined();
    const [mine] = await bonuses.fetchContactBonuses(tokenOf("admin"), CONTACT);
    expect(mine).toMatchObject({ used: 1, remaining: 0 });
    expect(mine!.voidedAt).not.toBeNull();
    expect(
      await bonuses.assignBookingBonus(tokenOf("admin"), {
        bookingId: booking,
        bonusId: bonus,
      }),
    ).toEqual({ error: "not_usable" });
    expect(h.rows("bookings")[0]!.bonus_id).toBe(bonus);
    for (const attempt of [
      bonuses.updateContactBonus(tokenOf("admin"), {
        bonusId: bonus,
        sessionsTotal: 9,
      }),
      bonuses.deleteContactBonus(tokenOf("admin"), bonus),
    ]) {
      expect(await attempt).toEqual({ error: "voided" });
    }
    expect(h.state.writes).toHaveLength(1);
  });
});

describe("bringing a cancelled booking back", () => {
  let problem: typeof import("@/lib/bonuses/reactivation").reactivationProblem;
  beforeAll(async () => {
    problem = (await import("@/lib/bonuses/reactivation")).reactivationProblem;
  });
  const cancelled = () => onBonus("b-9", "cancelled");

  test("is refused on a voided bonus, or one with no room left", async () => {
    h.state.tables.bookings = [cancelled()];
    expect(await problem("b-9")).toBeNull();
    h.rows("contact_bonuses")[0]!.voided_at = "2026-12-25T10:00:00Z";
    expect(await problem("b-9")).toBe("bonus_voided");
    Object.assign(h.rows("contact_bonuses")[0]!, {
      voided_at: null,
      sessions_total: 1,
    });
    h.state.tables.bookings = [cancelled(), onBonus("b-1", "confirmed")];
    expect(await problem("b-9")).toBe("bonus_full");
    // Already holding its session: nothing new is drawn.
    expect(await problem("b-1")).toBeNull();
  });
});
