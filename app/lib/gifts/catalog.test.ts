import { describe, expect, test } from "bun:test";
import { chainDb, filters, has, type Respond } from "@/lib/campaigns/fake-db";
import { GIFT_CHOICE_DEFAULT } from "./choice";
import {
  findGiftableTier,
  giftGroupOf,
  readGiftOptions,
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
  /** The switches an administrator saved; left out, nobody has chosen. */
  giftable?: Record<string, boolean>;
  failChoice?: boolean;
};

/** The database as the catalogue reads it. */
function world({
  tiers = [],
  states = {},
  failSettings = false,
  failTiers = false,
  giftable,
  failChoice = false,
}: World = {}) {
  const respond: Respond = (table, chain) => {
    if (table === "app_settings") {
      if (failChoice) return { data: null, error: { message: "boom" } };
      return {
        data: giftable
          ? { value: { giftable, featured: [null, null, null] } }
          : null,
        error: null,
      };
    }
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
const D = "44444444-4444-4444-8444-444444444444";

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

  test("the IV protocols are a group of their own, its Signature too; anything else is not given", () => {
    expect(giftGroupOf("intravenous-therapy", "Power Drip")).toBe("iv");
    expect(giftGroupOf("intravenous-therapy", "Essentia IV Signature")).toBe(
      "iv",
    );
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
  test("lists the active session types of the services given by default", async () => {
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

  test("a service off the site gives nothing; one that only cannot be booked online does", async () => {
    const given = async (state: { active: boolean; visible: boolean }) =>
      (
        await readGiftables(
          world({
            tiers: [tier({ id: A })],
            states: { "manual-therapies": state },
          }).db,
          "en",
        )
      )?.length;
    expect(await given({ active: true, visible: false })).toBe(0);
    // A card is redeemed by the team, which books whatever the website does.
    expect(await given({ active: false, visible: true })).toBe(1);
  });

  test("a service with no row offers nothing: this read decides what is charged", async () => {
    const { db } = world({
      tiers: [tier({ id: A })],
      states: { "manual-therapies": null },
    });
    expect(await readGiftables(db, "en")).toEqual([]);
  });

  test("an IV protocol is given only once it is switched on, and only that one", async () => {
    const tiers = [
      tier({ id: A, service_id: "intravenous-therapy", label: "Power Drip" }),
      tier({ id: B, service_id: "intravenous-therapy", label: "NAD+" }),
    ];
    expect(await readGiftables(world({ tiers }).db, "es")).toEqual([]);
    const list = await readGiftables(
      world({ tiers, giftable: { [A]: true } }).db,
      "es",
    );
    expect(list?.map((g) => [g.name, g.group])).toEqual([["Power Drip", "iv"]]);
  });

  test("a treatment switched off for gifts is not given; one nobody decided about follows its service", async () => {
    const list = await readGiftables(
      world({
        tiers: [
          tier({ id: A, label: "Espira" }),
          tier({ id: B, label: "Pulse" }),
        ],
        giftable: { [A]: false },
      }).db,
      "es",
    );
    expect(list?.map((g) => g.name)).toEqual(["Pulse"]);
  });

  test("switched on here and off in Settings is not given", async () => {
    const { db } = world({
      tiers: [tier({ id: A, active: false })],
      giftable: { [A]: true },
    });
    expect(await readGiftables(db, "es")).toEqual([]);
  });

  test("a choice that cannot be read is no list at all: something may be switched off", async () => {
    const { db } = world({ tiers: [tier({ id: A })], failChoice: true });
    expect(await readGiftables(db, "es")).toBeNull();
    expect(await findGiftableTier(db, A)).toBe("failed");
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

describe("readGiftOptions", () => {
  test("every session type is listed, with its switch and what stops it", async () => {
    const { db } = world({
      tiers: [
        tier({ id: A, label: "Espira" }),
        tier({ id: B, label: "Essentia Signature", active: false }),
        tier({ id: C, label: "Pulse", price_eur: null }),
        tier({ id: D, service_id: "intravenous-therapy", label: "NAD+" }),
      ],
    });
    const options = await readGiftOptions(db, GIFT_CHOICE_DEFAULT);
    expect(options).toHaveLength(4);
    const of = (id: string) => options?.find((o) => o.tierId === id);
    expect(of(A)).toEqual({
      tierId: A,
      name: "Espira",
      group: "body",
      minutes: 30,
      priceCents: 7000,
      given: true,
      blocked: null,
    });
    // Off in Settings: listed with its price, so its absence is explained.
    expect(of(B)).toMatchObject({
      group: "experience",
      priceCents: 7000,
      blocked: "session_off",
    });
    expect(of(C)).toMatchObject({ priceCents: null, blocked: "incomplete" });
    expect(of(D)).toMatchObject({ group: "iv", given: false, blocked: null });
  });

  test("a service off the site blocks all of its own", async () => {
    const { db } = world({
      tiers: [tier({ id: A })],
      states: { "manual-therapies": { active: true, visible: false } },
    });
    expect(await readGiftOptions(db, GIFT_CHOICE_DEFAULT)).toMatchObject([
      { tierId: A, given: true, blocked: "service_off" },
    ]);
  });

  test("what is sold is exactly what is switched on and not stopped", async () => {
    const tiers = [
      tier({ id: A }),
      tier({ id: B, label: "Pulse", active: false }),
      tier({ id: C, service_id: "facial-therapies", label: "Aurum" }),
      tier({ id: D, service_id: "intravenous-therapy", label: "NAD+" }),
    ];
    const giftable = { [B]: true, [C]: false, [D]: true };
    const { db } = world({ tiers, giftable });
    const options = await readGiftOptions(db, {
      giftable,
      featured: [null, null, null],
    });
    const sold = await readGiftables(db, "es");
    expect(sold?.map((g) => g.tierId)).toEqual(
      options!
        .filter((o) => o.given && o.blocked === null)
        .map((o) => o.tierId),
    );
    expect(sold?.map((g) => g.tierId).sort()).toEqual([A, D].sort());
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
