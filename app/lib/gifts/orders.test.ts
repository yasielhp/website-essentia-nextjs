import { describe, expect, test } from "bun:test";
import { bonusOrderId } from "@/lib/bonuses/orders";
import { giftDeskOrderId, giftOrderId } from "./orders";

describe("giftOrderId", () => {
  test("is twelve characters, four digits first, with a G", () => {
    const id = giftOrderId(new Date("2026-12-01T10:00:00Z"), () => 500);
    expect(id).toHaveLength(12);
    expect(/^\d{4}/.test(id)).toBe(true);
    expect(id).toContain("G");
    expect(/^[0-9A-Z]+$/.test(id)).toBe(true);
  });

  test("pads the salt", () => {
    expect(giftOrderId(new Date(12345678), () => 0)).toBe("12345678G000");
    expect(giftOrderId(new Date(12345678), () => 7)).toBe("12345678G007");
  });

  test("can never equal a booking's order (all digits) or a bonus's (a B)", () => {
    const id = giftOrderId();
    expect(/^\d+$/.test(id)).toBe(false);
    expect(id).not.toContain("B");
    const now = new Date(12345678);
    expect(giftOrderId(now, () => 5)).not.toBe(bonusOrderId(now, () => 0.005));
  });

  test("the salt comes from the system's random source by default", () => {
    const original = Math.random;
    Math.random = () => {
      throw new Error("not Math.random");
    };
    try {
      expect(giftOrderId()).toHaveLength(12);
    } finally {
      Math.random = original;
    }
  });
});

describe("giftDeskOrderId", () => {
  test("the gift's shape with a D, so never an order the bank was asked about", () => {
    const now = new Date(12345678);
    expect(giftDeskOrderId(now, () => 7)).toBe("12345678D007");
    expect(giftDeskOrderId(now, () => 7)).not.toBe(giftOrderId(now, () => 7));
  });
});
