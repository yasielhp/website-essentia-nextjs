import { describe, expect, test } from "bun:test";
import { generateGiftCode } from "./code";
import { GIFT_CODE_ALPHABET, isGiftCode } from "./rules";

describe("generateGiftCode", () => {
  test("ESS- and eight characters of the alphabet", () => {
    for (let i = 0; i < 200; i++) {
      const code = generateGiftCode();
      expect(isGiftCode(code)).toBe(true);
      expect(code).toMatch(/^ESS-[A-Z2-9]{8}$/);
    }
  });

  test("draws with the injected source, one character per draw", () => {
    const seen: number[] = [];
    const code = generateGiftCode((max) => {
      seen.push(max);
      return 0;
    });
    expect(code).toBe("ESS-AAAAAAAA");
    expect(seen).toEqual(Array(8).fill(GIFT_CODE_ALPHABET.length));
  });

  test("never uses Math.random", () => {
    const original = Math.random;
    Math.random = () => {
      throw new Error("Math.random must not be used for a code");
    };
    try {
      expect(isGiftCode(generateGiftCode())).toBe(true);
    } finally {
      Math.random = original;
    }
  });

  test("codes are not all the same", () => {
    const codes = new Set(Array.from({ length: 50 }, () => generateGiftCode()));
    expect(codes.size).toBeGreaterThan(45);
  });
});
