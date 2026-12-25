import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { GiftTreatment } from "@/lib/gifts/catalog";
import { copyKeyFor, toCatalogItems } from "./catalog-items";

const ID_A = "5b0a6a0e-3f3b-4c53-8f4e-0c7f0a1d2b3c";
const ID_B = "9d1c7f2e-1a4b-4e8a-9a55-6b2d3c4e5f60";
const ID_C = "0f9e8d7c-6b5a-4f3e-8d2c-1b0a9f8e7d6c";

const treatment = (over: Partial<GiftTreatment> = {}): GiftTreatment => ({
  tierId: ID_A,
  serviceId: "manual-therapies",
  name: "Espira",
  minutes: 60,
  priceCents: 7000,
  group: "body",
  ...over,
});

describe("toCatalogItems", () => {
  test("writes the price as text, in the language asked for, from the cents", () => {
    const [es] = toCatalogItems([treatment()], "es");
    const [en] = toCatalogItems([treatment({ priceCents: 7250 })], "en");
    expect(es!.priceText.replace(/\s/g, " ")).toBe("70 €");
    expect(en!.priceText).toBe("€72.50");
    expect(es!.minutes).toBe(60);
    expect(es!.tierId).toBe(ID_A);
  });

  test("leaves out what cannot be bought, and lists a session type once", () => {
    const items = toCatalogItems(
      [
        treatment(),
        treatment({ tierId: "not-an-id" }),
        treatment({ tierId: ID_B, name: "  " }),
        treatment({ tierId: ID_B, minutes: 0 }),
        treatment({ tierId: ID_B, minutes: 59.5 }),
        treatment({ tierId: ID_B, priceCents: 0 }),
        treatment({ tierId: ID_B, priceCents: -100 }),
        treatment({ tierId: ID_B, priceCents: 70.5 }),
        treatment({ tierId: ID_B, group: "spa" as GiftTreatment["group"] }),
        treatment({ name: "Espira again" }),
      ],
      "es",
    );
    expect(items.map((i) => i.tierId)).toEqual([ID_A]);
    expect(items[0]!.name).toBe("Espira");
  });

  test("names each treatment for the address as the booking links do", () => {
    const slugs = (list: GiftTreatment[], locale: "es" | "en" = "es") =>
      toCatalogItems(list, locale).map((i) => `${i.serviceId}/${i.slug}`);
    expect(slugs([treatment()])).toEqual(["manual-therapies/espira"]);
    // The site has no such treatment: made from its name.
    expect(slugs([treatment({ name: "Sesión Única & Más" })])).toEqual([
      "manual-therapies/sesion-unica-mas",
    ]);
    // Sold in two lengths: each says its own.
    expect(
      slugs([treatment(), treatment({ tierId: ID_B, minutes: 90 })]),
    ).toEqual(["manual-therapies/espira-60", "manual-therapies/espira-90"]);
  });

  test("orders by group, then as the catalogue gave them", () => {
    const items = toCatalogItems(
      [
        treatment({ tierId: ID_A, name: "Zeta", group: "experience" }),
        treatment({ tierId: ID_B, name: "Beta", group: "body" }),
        treatment({ tierId: ID_C, name: "Alfa", group: "facial" }),
        treatment({
          tierId: "11111111-2222-3333-4444-555555555555",
          name: "Gamma",
          group: "body",
        }),
      ],
      "en",
    );
    expect(items.map((i) => i.name)).toEqual(["Alfa", "Beta", "Gamma", "Zeta"]);
  });

  test("an empty or failed catalogue is an empty list", () => {
    expect(toCatalogItems([], "es")).toEqual([]);
  });

  test("never types a price: the figure is the catalogue's own", () => {
    const [item] = toCatalogItems([treatment({ priceCents: 123400 })], "en");
    expect(item!.priceText).toBe("€1,234");
  });
});

describe("the picture of each treatment", () => {
  test("is the one its own page has, whichever name the database gives it, and none is made up", () => {
    const [espira, signature, unknown] = toCatalogItems(
      [
        treatment({ tierId: ID_A, name: "Espira" }),
        treatment({ tierId: ID_B, name: "Essentia Signature" }),
        treatment({ tierId: ID_C, name: "Nobody's" }),
      ],
      "es",
    );
    for (const item of [espira!, signature!]) {
      expect(item.image).toContain(item.copyKey!);
      expect(existsSync(join(process.cwd(), "public", item.image!))).toBe(true);
    }
    expect(unknown!.image).toBeNull();
  });
});

describe("copyKeyFor", () => {
  test("a treatment the site has words for is found by name", () => {
    expect(copyKeyFor("Essentia Signature")).toBe("essentia-signature");
    expect(copyKeyFor("  essentia signature ")).toBe("essentia-signature");
  });

  test("a name nobody declares has no key", () => {
    expect(copyKeyFor("A treatment nobody has heard of")).toBeNull();
    expect(copyKeyFor("")).toBeNull();
  });
});
