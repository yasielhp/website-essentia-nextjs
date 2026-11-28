import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  paymentSeedPrice,
  repricedOnEdit,
  storedPriceOf,
  type StoredPricing,
} from "./edit-price";

/**
 * What "Paid" is prefilled with on the dashboard's edit screen. A booking with
 * a coupon (list 50 €, coupon −7 €) is stored at 43 €; the screen used to seed
 * the LIST price, so saving "paid" wrote 50 against 43 and the ledger counted
 * the discount as income.
 */

const loaded: StoredPricing = {
  tierId: "tier-a",
  location: "centro",
  priceEur: 43,
};
const same = { tierId: "tier-a", location: "centro" };

describe("repricedOnEdit", () => {
  test("nothing known of the booking as it was: priced again", () => {
    expect(repricedOnEdit(null, same)).toBe(true);
  });

  test("the same session type and the same place: the stored price stands", () => {
    expect(repricedOnEdit(loaded, same)).toBe(false);
  });

  test("another session type: priced again", () => {
    expect(repricedOnEdit(loaded, { ...same, tierId: "tier-b" })).toBe(true);
  });

  test("another place: priced again", () => {
    expect(repricedOnEdit(loaded, { ...same, location: "habitacion" })).toBe(
      true,
    );
  });

  test("a session type that failed to load (empty) is a change, as the save reads it", () => {
    expect(repricedOnEdit(loaded, { ...same, tierId: "" })).toBe(true);
  });

  test("changing the place and coming back is no change", () => {
    expect(repricedOnEdit(loaded, { ...same, location: "centro" })).toBe(false);
  });
});

describe("storedPriceOf", () => {
  test("a number or the string the database returns", () => {
    expect(storedPriceOf(43)).toBe(43);
    expect(storedPriceOf("43.00")).toBe(43);
    expect(storedPriceOf("42.5")).toBe(42.5);
  });

  test("no price recorded is null, never 0", () => {
    expect(storedPriceOf(null)).toBeNull();
    expect(storedPriceOf(undefined)).toBeNull();
    expect(storedPriceOf("")).toBeNull();
    expect(storedPriceOf("  ")).toBeNull();
    expect(storedPriceOf("n/a")).toBeNull();
    expect(storedPriceOf(Number.NaN)).toBeNull();
    expect(storedPriceOf(-5)).toBeNull();
  });

  test("a recorded 0 is a price", () => {
    expect(storedPriceOf(0)).toBe(0);
    expect(storedPriceOf("0.00")).toBe(0);
  });
});

describe("paymentSeedPrice", () => {
  test("unchanged, with a coupon-discounted price: the stored price, not the list one", () => {
    expect(
      paymentSeedPrice({ original: loaded, now: same, listPrice: 50 }),
    ).toBe(43);
  });

  test("the stored price comes as the string the database sends", () => {
    expect(
      paymentSeedPrice({
        original: { ...loaded, priceEur: "43.00" },
        now: same,
        listPrice: 50,
      }),
    ).toBe(43);
  });

  test("the session type changed: the list price of the new one", () => {
    expect(
      paymentSeedPrice({
        original: loaded,
        now: { ...same, tierId: "tier-b" },
        listPrice: 80,
      }),
    ).toBe(80);
  });

  test("the place changed: the list price of the new place", () => {
    expect(
      paymentSeedPrice({
        original: loaded,
        now: { ...same, location: "habitacion" },
        listPrice: 65,
      }),
    ).toBe(65);
  });

  test("changed to a session type with no list price: nothing to prefill", () => {
    expect(
      paymentSeedPrice({
        original: loaded,
        now: { ...same, tierId: "" },
        listPrice: null,
      }),
    ).toBeNull();
  });

  test("no stored price (an old row), unchanged: falls back to the list price", () => {
    expect(
      paymentSeedPrice({
        original: { ...loaded, priceEur: null },
        now: same,
        listPrice: 50,
      }),
    ).toBe(50);
    expect(
      paymentSeedPrice({
        original: { ...loaded, priceEur: "" },
        now: same,
        listPrice: 50,
      }),
    ).toBe(50);
  });

  test("a stored 0 stays 0: the list price would count money never charged", () => {
    expect(
      paymentSeedPrice({
        original: { ...loaded, priceEur: 0 },
        now: same,
        listPrice: 50,
      }),
    ).toBe(0);
  });

  test("no stored price and no list price: null", () => {
    expect(
      paymentSeedPrice({
        original: { ...loaded, priceEur: null },
        now: same,
        listPrice: null,
      }),
    ).toBeNull();
  });

  test("the booking is not loaded yet: the list price, which is none while no session type is chosen", () => {
    expect(
      paymentSeedPrice({ original: null, now: same, listPrice: null }),
    ).toBeNull();
    expect(paymentSeedPrice({ original: null, now: same, listPrice: 50 })).toBe(
      50,
    );
  });

  test("it agrees with the save: priced again exactly when the save writes a price", () => {
    // Whenever the save keeps the stored price, the screen seeds that same
    // price; whenever the save writes the list price, the screen seeds it.
    const nows = [
      same,
      { ...same, tierId: "tier-b" },
      { ...same, location: "habitacion" },
      { tierId: "", location: "" },
    ];
    for (const now of nows) {
      const seed = paymentSeedPrice({ original: loaded, now, listPrice: 99 });
      expect(seed).toBe(repricedOnEdit(loaded, now) ? 99 : 43);
    }
  });
});

describe("the edit screen and its save use it", () => {
  const read = (path: string) =>
    readFileSync(
      join(import.meta.dir, "../../(dashboard)/dashboard/bookings", path),
      "utf8",
    );
  const page = read("[id]/edit/page.tsx");
  const save = read("[id]/edit/save-booking.ts");
  const hook = read("[id]/edit/use-booking-edit-data.ts");

  test("the payment fields are seeded through paymentSeedPrice, from the stored booking and the chosen type and place", () => {
    const start = page.indexOf("<PaymentFields");
    expect(start).toBeGreaterThan(-1);
    const fields = page.slice(start, page.indexOf("/>", start));
    expect(fields).toMatch(/priceEur=\{\s*paymentSeedPrice\(\{/);
    expect(fields).toMatch(/original:\s*origPricing/);
    expect(fields).toMatch(/now:\s*\{\s*tierId,\s*location\s*\}/);
    expect(fields).toMatch(/listPrice:\s*selectedTier/);
    expect(page).toMatch(
      /import \{ paymentSeedPrice \} from "@\/lib\/bookings\/edit-price"/,
    );
  });

  test("the screen no longer hands the list price straight to the payment fields", () => {
    const start = page.indexOf("<PaymentFields");
    const fields = page.slice(start, page.indexOf("/>", start));
    expect(fields).not.toMatch(/priceEur=\{\s*selectedTier/);
  });

  test("the hook keeps the stored price, session type and place of the booking as loaded", () => {
    expect(hook).toMatch(/setOrigPricing\(\{/);
    expect(hook).toMatch(/tierId:\s*b\.tier_id \?\? ""/);
    expect(hook).toMatch(/location:\s*b\.location \?\? ""/);
    expect(hook).toMatch(/priceEur:\s*b\.price_eur/);
  });

  test("the save asks the same predicate, and keeps no copy of it", () => {
    expect(save).toMatch(/repricedOnEdit\(original, draft\)/);
    expect(save).toMatch(
      /import \{ repricedOnEdit \} from "@\/lib\/bookings\/edit-price"/,
    );
    expect(save).not.toMatch(/draft\.tierId\s*!==\s*original\.tierId/);
    expect(save).not.toMatch(/draft\.location\s*!==\s*original\.location/);
    // The price is written only when it was priced again.
    expect(save).toMatch(/\.\.\.\(repriced\s*\?\s*\{\s*price_eur:/);
  });
});
