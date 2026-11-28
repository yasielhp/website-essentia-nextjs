import { describe, expect, test } from "bun:test";
import en from "../../../messages/en/common.json";
import es from "../../../messages/es/common.json";

/**
 * The few words of the public window that are the site's and not the
 * administrator's: «Cerrar» / "Close" (the common one), what is said before the
 * code, and the two lines that tell the discount. In both languages, with the
 * same placeholders, and nothing blank.
 */

describe("the words of the public window", () => {
  test("the same keys in both languages, nothing blank", () => {
    expect(Object.keys(es.promoModal).sort()).toEqual(
      Object.keys(en.promoModal).sort(),
    );
    expect(Object.keys(es.promoModal).sort()).toEqual([
      "code",
      "discountFixed",
      "discountPercent",
    ]);
    for (const text of [
      ...Object.values(es.promoModal),
      ...Object.values(en.promoModal),
    ]) {
      expect(text.trim()).not.toBe("");
      expect(text).toBe(text.trim());
    }
  });

  test("the discount lines take the number or the amount, and only that", () => {
    expect(es.promoModal.discountPercent).toBe("{value} % de descuento");
    expect(en.promoModal.discountPercent).toBe("{value}% off");
    expect(es.promoModal.discountFixed).toBe("{amount} de descuento");
    expect(en.promoModal.discountFixed).toBe("{amount} off");
  });

  test("the close button's name is the site's own, in both languages", () => {
    expect(es.close).toBe("Cerrar");
    expect(en.close).toBe("Close");
  });
});
