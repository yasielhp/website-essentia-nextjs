import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { GIFTS_ON_SALE } from "@/constants/gifts";
import { giftsOnSale, giftsShown } from "./switch";

const ENV = process.env.VERCEL_ENV;
afterEach(() => {
  if (ENV === undefined) delete process.env.VERCEL_ENV;
  else process.env.VERCEL_ENV = ENV;
});

describe("the gifts switch", () => {
  test("is on: a gift card can be bought", () => {
    expect(GIFTS_ON_SALE).toBe(true);
    expect(giftsOnSale()).toBe(true);
  });

  test("the page is shown everywhere, production included", () => {
    for (const env of ["production", "preview", "development", undefined]) {
      if (env === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = env;
      expect(giftsShown()).toBe(true);
    }
  });

  test("turned off, production hides the page and only production does", () => {
    // The constant cannot be flipped from here: the rule is read instead.
    const source = readFileSync(join(import.meta.dir, "switch.ts"), "utf8");
    expect(source).toContain(
      'return GIFTS_ON_SALE || process.env.VERCEL_ENV !== "production";',
    );
  });
});
