import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The home page's composition, read from its source (owner's decisions,
 * 2026-12-07): the Método Essentia's block goes BEFORE the catalogue, and the
 * gifts' band «Regala tiempo. Regala cuidado.» after it. What each block draws
 * is tested beside it (`method.test.tsx`, `gifts-render.test.tsx`); this pins
 * where they are mounted and how they are told to hide.
 */
const page = readFileSync(
  join(import.meta.dir, "../../../(site)/[locale]/(page)/page.tsx"),
  "utf8",
);

const at = (piece: string) => page.indexOf(piece);

describe("the home page", () => {
  test("the method's block is mounted after the brand statement and before the catalogue", () => {
    expect(at("<BrandStatement />")).toBeGreaterThan(-1);
    expect(at("<MethodBlock")).toBeGreaterThan(at("<BrandStatement />"));
    expect(at("<ServicesOverview />")).toBeGreaterThan(at("<MethodBlock"));
  });

  test("the gifts' band is mounted after the catalogue, once, and the page never asks the switch itself", () => {
    expect(at("<GiftHomeSection />")).toBeGreaterThan(
      at("<ServicesOverview />"),
    );
    expect(at("<Testimonials />")).toBeGreaterThan(at("<GiftHomeSection />"));
    expect(page.split("<GiftHomeSection").length - 1).toBe(1);
    // The section asks `giftsShown()` itself, on the server, and draws nothing
    // while the gifts are off: the page has no second opinion about it.
    expect(page).not.toContain("giftsShown");
    expect(page).not.toContain("GIFTS_ON_SALE");
  });

  test("the method's block is told when its treatment is switched off in Settings, which the browser cannot read", () => {
    expect(page).toContain("isTreatmentHidden(");
    expect(page).toContain('"manual-therapies"');
    expect(page).toContain("METHOD_TREATMENT_ID");
    expect(page).toContain("<MethodBlock hidden={methodHidden} />");
  });

  test("two blocks of the same dark green are never next to each other", () => {
    // Petroleum: the method's block and the gifts' band; the catalogue between
    // them and the testimonials after are on sand.
    const order = [
      "<MethodBlock",
      "<ServicesOverview />",
      "<GiftHomeSection />",
    ];
    expect(order.map(at)).toEqual([...order.map(at)].sort((a, b) => a - b));
  });
});
