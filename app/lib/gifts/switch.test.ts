import { afterEach, describe, expect, test } from "bun:test";
import { GIFTS_ON_SALE } from "@/constants/gifts";
import { giftsOnSale, giftsShown } from "./switch";

const ENV = process.env.VERCEL_ENV;
afterEach(() => {
  if (ENV === undefined) delete process.env.VERCEL_ENV;
  else process.env.VERCEL_ENV = ENV;
});

describe("the gifts switch", () => {
  test("ships dark", () => {
    expect(GIFTS_ON_SALE).toBe(false);
    expect(giftsOnSale()).toBe(false);
  });

  test("production does not show the page while it is off", () => {
    process.env.VERCEL_ENV = "production";
    expect(giftsShown()).toBe(false);
  });

  test("previews and development can see it, but nothing is on sale", () => {
    for (const env of ["preview", "development", undefined]) {
      if (env === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = env;
      expect(giftsShown()).toBe(true);
      expect(giftsOnSale()).toBe(false);
    }
  });
});
