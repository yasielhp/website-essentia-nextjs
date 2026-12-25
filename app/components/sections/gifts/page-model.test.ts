import { describe, expect, test } from "bun:test";
import type { GiftTreatment } from "@/lib/gifts/catalog";
import {
  DELIVERY_HOUR_CANARY,
  GIFT_VALID_MONTHS,
  giftExpiry,
} from "@/lib/gifts/rules";
import { formatLongDate } from "@/utils/format";
import { deliverOnBounds } from "@/lib/gifts/schema";
import { buildGiftsPageModel, deliveryTime, expiryDay } from "./page-model";

const ID_A = "5b0a6a0e-3f3b-4c53-8f4e-0c7f0a1d2b3c";
const ID_B = "9d1c7f2e-1a4b-4e8a-9a55-6b2d3c4e5f60";

const treatments: GiftTreatment[] = [
  {
    tierId: ID_A,
    serviceId: "manual-therapies",
    name: "Espira",
    minutes: 60,
    priceCents: 7000,
    group: "body",
  },
  {
    tierId: ID_B,
    serviceId: "facial-therapies",
    name: "Anesis",
    minutes: 45,
    priceCents: 6000,
    group: "facial",
  },
];

const NOW = new Date("2026-12-07T12:00:00Z");

const model = (
  search: Record<string, unknown> = {},
  locale: "es" | "en" = "es",
) => buildGiftsPageModel({ treatments, locale, now: NOW, search });

describe("expiryDay", () => {
  test("reads a day, or an instant on the Canary calendar", () => {
    expect(expiryDay("2027-12-07")).toBe("2027-12-07");
    expect(expiryDay("2027-12-07T23:59:59.000Z")).toBe("2027-12-07");
    expect(expiryDay(new Date("2027-12-07T12:00:00Z"))).toBe("2027-12-07");
    // 23:30 UTC in August is already the next day in the Canaries (UTC+1).
    expect(expiryDay(new Date("2027-08-06T23:30:00Z"))).toBe("2027-08-07");
  });

  test("anything else is no day, and the page says nothing of one", () => {
    expect(expiryDay(null)).toBeNull();
    expect(expiryDay(undefined)).toBeNull();
    expect(expiryDay("soon")).toBeNull();
    expect(expiryDay(new Date("nope"))).toBeNull();
    expect(expiryDay(42)).toBeNull();
  });
});

describe("deliveryTime", () => {
  test("writes the hour as the buyer reads a clock", () => {
    expect(deliveryTime(8)).toBe("08:00");
    expect(deliveryTime(14)).toBe("14:00");
  });
});

describe("buildGiftsPageModel", () => {
  test("the cards, with their prices written, and no preselection by default", () => {
    const m = model();
    expect(m.items.map((i) => i.name)).toEqual(["Anesis", "Espira"]);
    expect(m.items.every((i) => i.priceText.length > 0)).toBe(true);
    expect(m.initialTierId).toBeNull();
    expect(m.notice).toBeNull();
  });

  test("the address preselects a treatment that is on offer, and only that", () => {
    const named = (service: string, treatment: string) =>
      model({ service, treatment }).initialTierId;
    expect(named("manual-therapies", "espira")).toBe(ID_A);
    expect(named("facial-therapies", "anesis")).toBe(ID_B);
    expect(named("facial-therapies", "espira")).toBeNull();
    // What it was before.
    expect(model({ tier: ID_A }).initialTierId).toBe(ID_A);
    expect(
      model({ tier: "0f9e8d7c-6b5a-4f3e-8d2c-1b0a9f8e7d6c" }).initialTierId,
    ).toBeNull();
    expect(model({ tier: "nonsense" }).initialTierId).toBeNull();
    expect(model({ tier: [ID_A, ID_B] }).initialTierId).toBeNull();
  });

  test("?gift= asks for its notice, and nothing else does", () => {
    expect(model({ gift: "thanks" }).notice).toBe("thanks");
    expect(model({ gift: "cancelled" }).notice).toBe("cancelled");
    expect(model({ gift: "yes" }).notice).toBeNull();
  });

  test("the validity is the constant's, never typed, and the last day follows it", () => {
    const m = model();
    expect(m.expiry?.months).toBe(GIFT_VALID_MONTHS);
    // The contract's own last day for a card paid today, written in the
    // page's language.
    expect(m.expiry?.date).toBe(
      formatLongDate(expiryDay(giftExpiry(NOW))!, "es"),
    );
    expect(model({}, "es").expiry?.date).not.toBe(model({}, "en").expiry?.date);
  });

  test("the delivery days are the schema's own bounds, and the hour the contract's", () => {
    const m = model();
    expect(m.bounds).toEqual(deliverOnBounds(NOW));
    expect(m.deliveryTime).toBe(deliveryTime(DELIVERY_HOUR_CANARY));
  });

  test("nothing on offer is an empty list, not an error", () => {
    const m = buildGiftsPageModel({
      treatments: [],
      locale: "es",
      now: NOW,
      search: { tier: ID_A },
    });
    expect(m.items).toEqual([]);
    expect(m.initialTierId).toBeNull();
  });
});
