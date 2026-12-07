import { describe, expect, test } from "bun:test";
import { chainDb, filters, has, type Respond } from "@/lib/campaigns/fake-db";
import {
  findGiftableTier,
  giftGroupOf,
  readGiftables,
  toGiftTreatment,
} from "./catalog";

type Tier = {
  id: string;
  service_id: string;
  label: string | null;
  duration_minutes: number | null;
  price_eur: number | null;
  price_center_eur: number | null;
  active: boolean | null;
  sort_order: number;
};

const tier = (over: Partial<Tier> & { id: string }): Tier => ({
  service_id: "manual-therapies",
  label: "Espira",
  duration_minutes: 30,
  price_eur: 70,
  price_center_eur: null,
  active: true,
  sort_order: 0,
  ...over,
});

type World = {
  tiers?: Tier[];
  states?: Record<string, { active: boolean; visible: boolean } | null>;
  failSettings?: boolean;
  failTiers?: boolean;
};

/** The database as the catalogue reads it. */
function world({
  tiers = [],
  states = {},
  failSettings = false,
  failTiers = false,
}: World = {}) {
  const respond: Respond = (table, chain) => {
    if (table === "service_settings") {
      if (failSettings) return { data: null, error: { message: "boom" } };
      const id = String(filters(chain).id);
      const state = id in states ? states[id] : { active: true, visible: true };
      return { data: state ? { id, ...state } : null, error: null };
    }
    if (table === "service_tiers") {
      if (failTiers) return { data: null, error: { message: "boom" } };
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
    throw new Error(`unexpected table ${table}`);
  };
  return chainDb(respond);
}

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";

describe("giftGroupOf", () => {
  test("facials, body treatments and the Signature experience", () => {
    expect(giftGroupOf("facial-therapies", "Aurum")).toBe("facial");
    expect(giftGroupOf("manual-therapies", "Espira")).toBe("body");
    expect(giftGroupOf("manual-therapies", "Essentia Signature")).toBe(
      "experience",
    );
    // Kinéa Signature is a facial, not the experience.
    expect(giftGroupOf("facial-therapies", "Kinéa Signature")).toBe("facial");
  });

  test("IV and anything else are not given", () => {
    expect(giftGroupOf("intravenous-therapy", "Power Drip")).toBeNull();
    expect(giftGroupOf("contrast-therapy", "x")).toBeNull();
  });
});

describe("toGiftTreatment", () => {
  test("the centre's price, falling back to the web one, in cents", () => {
    expect(toGiftTreatment(tier({ id: A, price_center_eur: 65 }))).toEqual({
      tierId: A,
      serviceId: "manual-therapies",
      name: "Espira",
      minutes: 30,
      priceCents: 6500,
      group: "body",
    });
    expect(toGiftTreatment(tier({ id: A }))?.priceCents).toBe(7000);
    expect(toGiftTreatment(tier({ id: A, price_eur: 79.99 }))?.priceCents).toBe(
      7999,
    );
  });

  test("a session type that is off, unnamed, unpriced or with no length is not one", () => {
    expect(toGiftTreatment(tier({ id: A, active: false }))).toBeNull();
    expect(toGiftTreatment(tier({ id: A, active: null }))).toBeNull();
    expect(toGiftTreatment(tier({ id: A, label: "  " }))).toBeNull();
    expect(toGiftTreatment(tier({ id: A, label: null }))).toBeNull();
    expect(
      toGiftTreatment(tier({ id: A, price_eur: null, price_center_eur: null })),
    ).toBeNull();
    expect(toGiftTreatment(tier({ id: A, price_eur: 0 }))).toBeNull();
    expect(toGiftTreatment(tier({ id: A, duration_minutes: null }))).toBeNull();
    expect(toGiftTreatment(tier({ id: A, duration_minutes: 45.5 }))).toBeNull();
  });
});

describe("readGiftables", () => {
  test("lists the active session types of the two gift services", async () => {
    const { db } = world({
      tiers: [
        tier({ id: A, label: "Espira" }),
        tier({
          id: B,
          service_id: "facial-therapies",
          label: "Aurum",
          duration_minutes: 60,
          price_eur: 90,
        }),
        tier({ id: C, label: "Pulse", active: false, sort_order: 1 }),
      ],
    });
    const list = await readGiftables(db, "es");
    expect(list?.map((g) => [g.name, g.group])).toEqual([
      ["Aurum", "facial"],
      ["Espira", "body"],
    ]);
  });

  test("a service that is not offered gives nothing, whichever switch is off", async () => {
    for (const state of [
      { active: false, visible: true },
      { active: true, visible: false },
    ]) {
      const { db } = world({
        tiers: [tier({ id: A })],
        states: { "manual-therapies": state },
      });
      expect(await readGiftables(db, "en")).toEqual([]);
    }
  });

  test("a service with no row offers nothing: this read decides what is charged", async () => {
    const { db } = world({
      tiers: [tier({ id: A })],
      states: { "manual-therapies": null },
    });
    expect(await readGiftables(db, "en")).toEqual([]);
  });

  test("the IV service is never asked", async () => {
    const { db, log } = world({ tiers: [tier({ id: A })] });
    await readGiftables(db, "es");
    const asked = log
      .filter((q) => q.table === "service_tiers")
      .map((q) => filters(q.chain).service_id);
    expect(asked.sort()).toEqual(["facial-therapies", "manual-therapies"]);
  });

  test("a read that fails is no list at all, never a half one", async () => {
    expect(
      await readGiftables(world({ failSettings: true }).db, "es"),
    ).toBeNull();
    expect(
      await readGiftables(
        world({ tiers: [tier({ id: A })], failTiers: true }).db,
        "es",
      ),
    ).toBeNull();
  });
});

describe("findGiftableTier", () => {
  test("finds a giftable one with the price the checkout will charge", async () => {
    const { db } = world({ tiers: [tier({ id: A, price_center_eur: 65 })] });
    expect(await findGiftableTier(db, A)).toMatchObject({
      tierId: A,
      priceCents: 6500,
    });
  });

  test("an unknown, inactive, IV or not-offered session type is null", async () => {
    const off = world({ tiers: [tier({ id: A, active: false })] });
    expect(await findGiftableTier(off.db, A)).toBeNull();
    expect(await findGiftableTier(off.db, B)).toBeNull();
    const iv = world({
      tiers: [
        tier({ id: A, service_id: "intravenous-therapy", label: "Power Drip" }),
      ],
    });
    expect(await findGiftableTier(iv.db, A)).toBeNull();
    const hiddenService = world({
      tiers: [tier({ id: A })],
      states: { "manual-therapies": { active: true, visible: false } },
    });
    expect(await findGiftableTier(hiddenService.db, A)).toBeNull();
  });

  test("a database that cannot be read is failed, not null", async () => {
    expect(await findGiftableTier(world({ failTiers: true }).db, A)).toBe(
      "failed",
    );
    expect(
      await findGiftableTier(
        world({ tiers: [tier({ id: A })], failSettings: true }).db,
        A,
      ),
    ).toBe("failed");
  });
});
