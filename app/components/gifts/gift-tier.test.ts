import { afterAll, describe, expect, mock, test } from "bun:test";
import type { GiftTreatment } from "@/lib/gifts/catalog";
import { giftTargetFor, treatmentNames } from "./gift-tier";

// The catalogue and the switch are replaced for the last block and the real
// modules put back afterwards (`mock.module` is process-wide).
const realCatalog = { ...(await import("@/lib/gifts/catalog")) };
const realSwitch = { ...(await import("@/lib/gifts/switch")) };
let reads = 0;
let shown = true;
let catalog: GiftTreatment[] | "throws" = [];

mock.module("@/lib/gifts/catalog", () => ({
  ...realCatalog,
  giftableTreatments: async () => {
    reads += 1;
    if (catalog === "throws") throw new Error("down");
    return catalog;
  },
}));
mock.module("@/lib/gifts/switch", () => ({
  ...realSwitch,
  giftsShown: () => shown,
}));
afterAll(() => {
  mock.module("@/lib/gifts/catalog", () => realCatalog);
  mock.module("@/lib/gifts/switch", () => realSwitch);
});

const { giftButtonProps } = await import("./gift-button-props");

const TIER_A = "5b0a6a0e-3f3b-4c53-8f4e-0c7f0a1d2b3c";
const TIER_B = "9d1c7f2e-1a4b-4e8a-9a55-6b2d3c4e5f60";
const TIER_C = "0f9e8d7c-6b5a-4f3e-8d2c-1b0a9f8e7d6c";

const entry = (over: Partial<GiftTreatment>): GiftTreatment => ({
  tierId: TIER_A,
  serviceId: "manual-therapies",
  name: "Espira",
  minutes: 60,
  priceCents: 7000,
  group: "body",
  ...over,
});

describe("giftTargetFor", () => {
  test("one session type of that service under that name is the target", () => {
    const list = [
      entry({}),
      entry({ tierId: TIER_B, name: "Pulse" }),
      entry({ tierId: TIER_C, serviceId: "facial-therapies", name: "Anesis" }),
    ];
    expect(giftTargetFor(list, "manual-therapies", ["Espira"])).toEqual({
      tierId: TIER_A,
      experience: false,
    });
    expect(giftTargetFor(list, "facial-therapies", ["Anesis"])).toEqual({
      tierId: TIER_C,
      experience: false,
    });
  });

  test("an experience says so", () => {
    const list = [
      entry({ name: "Essentia Signature", group: "experience", minutes: 120 }),
    ];
    expect(
      giftTargetFor(list, "manual-therapies", ["Essentia Signature"]),
    ).toEqual({ tierId: TIER_A, experience: true });
  });

  test("a treatment is found by any of the names it has had", () => {
    const list = [entry({ name: "Drenaje Linfático Integrativo" })];
    expect(
      giftTargetFor(list, "manual-therapies", [
        "Drenaje Linfático Integrativo — Método Essentia",
        "Drenaje Linfático Integrativo",
      ]),
    ).toEqual({ tierId: TIER_A, experience: false });
  });

  test("two lengths of one treatment are not a target: never the wrong one", () => {
    const list = [
      entry({ tierId: TIER_A, minutes: 60 }),
      entry({ tierId: TIER_B, minutes: 90 }),
    ];
    expect(giftTargetFor(list, "manual-therapies", ["Espira"])).toBeNull();
  });

  test("the same session type listed twice is still one target", () => {
    const list = [entry({}), entry({})];
    expect(giftTargetFor(list, "manual-therapies", ["Espira"])?.tierId).toBe(
      TIER_A,
    );
  });

  test("another service's treatment of the same name, or none at all, is no target", () => {
    const list = [entry({ serviceId: "facial-therapies" })];
    expect(giftTargetFor(list, "manual-therapies", ["Espira"])).toBeNull();
    expect(giftTargetFor([], "manual-therapies", ["Espira"])).toBeNull();
    expect(giftTargetFor([entry({})], "manual-therapies", [])).toBeNull();
    expect(
      giftTargetFor([entry({})], "manual-therapies", ["Pulse"]),
    ).toBeNull();
  });
});

describe("treatmentNames", () => {
  test("is the title and every label the session type has carried", () => {
    expect(treatmentNames({ title: "A" })).toEqual(["A"]);
    expect(treatmentNames({ title: "A", tierLabels: ["B", "C"] })).toEqual([
      "A",
      "B",
      "C",
    ]);
  });
});

describe("giftButtonProps", () => {
  const ask = (offered = true) =>
    giftButtonProps({
      serviceId: "manual-therapies",
      titles: ["Espira"],
      locale: "es",
      offered,
    });

  test("while the gifts are not shown nothing is read and no button is drawn", async () => {
    shown = false;
    reads = 0;
    expect(await ask()).toEqual({ giftsShown: false });
    expect(reads).toBe(0);
  });

  test("a service that cannot be booked has no button, and reads nothing either", async () => {
    shown = true;
    reads = 0;
    expect(await ask(false)).toEqual({ giftsShown: false });
    expect(reads).toBe(0);
  });

  test("a service whose treatments are not given (the IV drips) has no button, and reads nothing", async () => {
    shown = true;
    reads = 0;
    catalog = [entry({})];
    expect(
      await giftButtonProps({
        serviceId: "intravenous-therapy",
        titles: ["Power Drip"],
        locale: "es",
        offered: true,
      }),
    ).toEqual({ giftsShown: false });
    expect(reads).toBe(0);
  });

  test("the services that have a button are exactly the ones whose treatments are given", async () => {
    shown = true;
    catalog = [entry({})];
    for (const serviceId of ["manual-therapies", "facial-therapies"]) {
      const answer = await giftButtonProps({
        serviceId,
        titles: ["Espira"],
        locale: "es",
        offered: true,
      });
      expect(answer.giftsShown).toBe(true);
    }
  });

  test("shown: the button carries the treatment when exactly one session type is its", async () => {
    shown = true;
    catalog = [entry({})];
    expect(await ask()).toEqual({
      giftsShown: true,
      tierId: TIER_A,
      experience: false,
    });
  });

  test("shown, but not matched or the catalogue failed: the button opens the page unchosen", async () => {
    shown = true;
    catalog = [];
    expect(await ask()).toEqual({ giftsShown: true });
    catalog = "throws";
    expect(await ask()).toEqual({ giftsShown: true });
  });
});
