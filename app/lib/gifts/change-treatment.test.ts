import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";

/**
 * `changeGiftTreatmentCore` run for real, with its role check, its catalogue
 * and its database replaced: what is asked of the database's function, and
 * that nothing is asked when the difference on the screen is not the real one.
 */
const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  guard: { ...(await import("@/lib/auth-guard")) },
  catalog: { ...(await import("@/lib/gifts/catalog")) },
};

const ID = "11111111-1111-4111-8111-111111111111";
const DRIP = "22222222-2222-4222-8222-222222222222";
const AURUM = "33333333-3333-4333-8333-333333333333";
const aurum = {
  tierId: AURUM,
  serviceId: "facial-therapies",
  name: "Aurum",
  minutes: 60,
  priceCents: 15000,
  group: "facial" as const,
};

let role: string;
let card: { price_cents: number } | null;
let extras: { extra_cents: number }[];
let treatment: typeof aurum | "failed" | null;
let answer: { data: unknown; error: unknown };
let calls: [string, Record<string, unknown>][];

function from(table: string) {
  const q = {
    select: () => q,
    eq: () => q,
    in: () => q,
    order: async () => ({ data: extras, error: null }),
    maybeSingle: async () => {
      expect(table).toBe("gift_cards");
      return { data: card, error: null };
    },
  };
  return q;
}

let core: typeof import("./change-treatment").changeGiftTreatmentCore;
beforeAll(async () => {
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => ({
      database: {
        from,
        rpc: async (name: string, args: Record<string, unknown>) => {
          calls.push([name, args]);
          return answer;
        },
      },
    }),
  }));
  mock.module("@/lib/auth-guard", () => ({
    ...real.guard,
    requireRole: async (_token: unknown, allowed: string[]) => {
      if (!allowed.includes(role)) {
        throw new real.guard.AuthError("forbidden", 403);
      }
      return { userId: "u-1", role };
    },
  }));
  mock.module("@/lib/gifts/catalog", () => ({
    ...real.catalog,
    findGiftableTier: async () => treatment,
  }));
  ({ changeGiftTreatmentCore: core } = await import("./change-treatment"));
});
afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/lib/auth-guard", () => real.guard);
  mock.module("@/lib/gifts/catalog", () => real.catalog);
});
beforeEach(() => {
  role = "staff";
  card = { price_cents: 12000 };
  extras = [];
  treatment = aurum;
  answer = { data: "ok", error: null };
  calls = [];
});

const input = (over: Record<string, unknown> = {}) => ({
  id: ID,
  fromTierId: DRIP,
  tierId: AURUM,
  expectedExtraCents: 3000,
  paidMethod: "cash",
  ...over,
});

describe("changeGiftTreatmentCore", () => {
  test("sends the catalogue's facts and the difference, never the browser's price", async () => {
    expect(await core("t", input())).toEqual({ ok: true });
    expect(calls).toEqual([
      [
        "change_gift_treatment",
        {
          p_id: ID,
          p_from_tier: DRIP,
          p_tier: AURUM,
          p_service: "facial-therapies",
          p_name: "Aurum",
          p_minutes: 60,
          p_price_cents: 15000,
          p_extra_cents: 3000,
          p_method: "cash",
          p_by: "u-1",
        },
      ],
    ]);
  });

  test("what was paid before counts: nothing left to collect, no method kept", async () => {
    extras = [{ extra_cents: 3000 }];
    expect(await core("t", input({ expectedExtraCents: 0 }))).toEqual({
      ok: true,
    });
    expect(calls[0]![1]).toMatchObject({ p_extra_cents: 0, p_method: null });
  });

  test("refused before anything is written", async () => {
    const no = async (over: Record<string, unknown> = {}) => {
      const reply = await core("t", input(over));
      return reply.ok ? "ok" : reply.error;
    };
    expect(await no({ expectedExtraCents: 2000 })).toBe("treatment_changed");
    expect(await no({ paidMethod: null })).toBe("invalid");
    expect(await no({ paidMethod: "online" })).toBe("invalid");
    expect(await no({ tierId: DRIP })).toBe("invalid");
    treatment = null;
    expect(await no()).toBe("not_giftable");
    treatment = "failed";
    expect(await no()).toBe("failed");
    treatment = aurum;
    card = null;
    expect(await no()).toBe("not_found");
    role = "partner";
    expect(await no()).toBe("forbidden");
    expect(calls).toEqual([]);
  });

  test("the database's answer is said as it is, and its own text never leaves", async () => {
    for (const [said, error] of [
      ["not_editable", "not_editable"],
      ["expired", "expired"],
      ["changed", "treatment_changed"],
      ["something else", "failed"],
    ]) {
      answer = { data: said, error: null };
      expect(await core("t", input())).toEqual({ ok: false, error } as never);
    }
    answer = { data: null, error: { message: "row of Ana" } };
    expect(await core("t", input())).toEqual({ ok: false, error: "failed" });
  });
});
