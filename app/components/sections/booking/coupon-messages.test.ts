import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import en from "../../../../messages/en/booking.json";
import es from "../../../../messages/es/booking.json";
import { COUPON_NOTICE_KEYS } from "@/lib/coupons/step-outcome";

/**
 * The words of the coupon in the payment step, in both languages: the same
 * keys with the same placeholders, a text for every notice the code can show,
 * every key read by the markup that draws it, and nothing left blank.
 */

type Tree = { [key: string]: string | Tree };

function flatten(node: Tree, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(node)) {
    if (typeof value === "string") out[`${prefix}${key}`] = value;
    else Object.assign(out, flatten(value, `${prefix}${key}.`));
  }
  return out;
}

const flat = {
  es: flatten(es.couponStep as unknown as Tree),
  en: flatten(en.couponStep as unknown as Tree),
};

const placeholders = (text: string) =>
  [...text.matchAll(/\{\s*([a-zA-Z_]+)\s*\}/g)].map((m) => m[1]).sort();

const LINE = readFileSync(
  join(import.meta.dir, "steps", "coupon-line.tsx"),
  "utf8",
);

describe("booking.couponStep", () => {
  test("Spanish and English have exactly the same keys, none blank, with the same placeholders", () => {
    expect(Object.keys(flat.es).sort()).toEqual(Object.keys(flat.en).sort());
    for (const key of Object.keys(flat.es)) {
      expect(flat.es[key]!.trim()).not.toBe("");
      expect(flat.en[key]!.trim()).not.toBe("");
      expect(placeholders(flat.es[key]!)).toEqual(placeholders(flat.en[key]!));
    }
  });

  test("there is a text for every notice the step can show, and for nothing else", () => {
    const errors = (messages: typeof es) =>
      Object.keys(messages.couponStep.errors).sort();
    expect(errors(es)).toEqual([...COUPON_NOTICE_KEYS].sort());
    expect(errors(en)).toEqual([...COUPON_NOTICE_KEYS].sort());
  });

  test("every key is read by the coupon row (the errors by the notice that names them)", () => {
    const used = new Set(
      [...LINE.matchAll(/\bt\(\s*"([A-Za-z0-9_]+)"/g)].map((m) => m[1]),
    );
    const direct = Object.keys(flat.es).filter(
      (key) => !key.startsWith("errors."),
    );
    expect(direct.filter((key) => !used.has(key))).toEqual([]);
    // The errors are read by their notice's name.
    expect(LINE).toContain("t(`errors.${error}`)");
  });

  test("every key the row reads exists", () => {
    const missing = [...LINE.matchAll(/\bt\(\s*"([A-Za-z0-9_]+)"/g)]
      .map((m) => m[1]!)
      .filter((key) => !(key in flat.es));
    expect(missing).toEqual([]);
  });

  test("the words the brief asks for", () => {
    expect(es.couponStep.prompt).toBe("¿Tienes un cupón?");
    expect(es.couponStep.apply).toBe("Aplicar");
    expect(es.couponStep.remove).toBe("Quitar");
    expect(es.couponStep.removeNamed).toBe("Quitar el cupón {code}");
    expect(es.couponStep.beaten).toBe(
      "Ya tienes un descuento igual o mayor por pagar online, así que el cupón no se aplica.",
    );
    expect(en.couponStep.beaten).toBe(
      "You already get an equal or bigger discount for paying online, so the coupon is not applied.",
    );
    // The button that closes the field says Close, not Cancel: it cancels nothing.
    expect(es.couponStep.cancel).toBe("Cerrar");
    expect(en.couponStep.cancel).toBe("Close");
    expect(en.couponStep.errors.notOpen).toBe(
      "We could not change the coupon on this booking. Check the summary and try again.",
    );
    expect(es.couponStep.nothingCharged).toBe("No se ha cobrado nada.");
  });

  test("a coupon is never written as a 'code' or 'voucher' of something else: Spanish says cupón, English coupon", () => {
    expect(JSON.stringify(es.couponStep)).not.toMatch(/\bvale\b|\bbono\b/i);
    expect(JSON.stringify(en.couponStep)).not.toMatch(/\bvoucher\b|\bpromo\b/i);
  });
});

describe("the percent beside the online discount", () => {
  test("Spanish writes it with a (non-breaking) space, as the window does (10 %); English without", () => {
    expect(es.confirmStep.discountPercent).toBe("(−{percent}\u00a0%)");
    expect(en.confirmStep.discountPercent).toBe("(−{percent}%)");
  });
});

describe("the sentences over the step that come from a payment that was not opened", () => {
  test("both exist in both languages, and both say that nothing was charged", () => {
    for (const messages of [es, en]) {
      expect(messages.confirmStep.priceChanged.trim()).not.toBe("");
      expect(messages.confirmStep.paymentTryAgain.trim()).not.toBe("");
    }
    expect(es.confirmStep.couponNotApplied).toBe(
      "No hemos podido aplicar el cupón. Revisa el resumen: no se ha cobrado nada.",
    );
    expect(en.confirmStep.couponNotApplied).toBe(
      "We could not apply the coupon. Check the summary: nothing was charged.",
    );
    expect(es.confirmStep.priceChanged).toMatch(/no se ha cobrado nada/);
    expect(es.confirmStep.paymentTryAgain).toMatch(/no se ha cobrado nada/);
    expect(en.confirmStep.priceChanged).toMatch(/nothing was charged/);
    expect(en.confirmStep.paymentTryAgain).toMatch(/nothing was charged/);
  });
});
