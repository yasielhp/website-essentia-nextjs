import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import en from "../../../messages/en/common.json";
import es from "../../../messages/es/common.json";

/**
 * The few words of the public window that are the site's and not the
 * administrator's: «Cerrar» / "Close" (the common one), what is said before the
 * code, the two lines that tell the discount, and what a screen reader is told
 * after the text of a link that opens another site in a new tab, and the
 * words of the small button that opens it again. In both languages, with the
 * same placeholders, and nothing blank.
 */

/** Every leaf of the window's words, as `key` or `reopen.key`. */
const leaves = (
  node: Record<string, unknown>,
  prefix = "",
): [string, string][] =>
  Object.entries(node).flatMap(([key, value]) =>
    typeof value === "string"
      ? [[`${prefix}${key}`, value] as [string, string]]
      : leaves(value as Record<string, unknown>, `${prefix}${key}.`),
  );

describe("the words of the public window", () => {
  test("the same keys in both languages, nothing blank", () => {
    const keys = (tree: Record<string, unknown>) =>
      leaves(tree)
        .map(([key]) => key)
        .sort();
    expect(keys(es.promoModal)).toEqual(keys(en.promoModal));
    expect(keys(es.promoModal)).toEqual([
      "capture.consentSuffix",
      "capture.done",
      "capture.emailLabel",
      "capture.emailPlaceholder",
      "capture.errors.rateLimited",
      "capture.errors.unavailable",
      "capture.purposeValue",
      "capture.sending",
      "capture.successBody",
      "capture.successTitle",
      "chipFixed",
      "chipPercent",
      "code",
      "discountFixed",
      "discountPercent",
      "newTab",
      "reopen.context",
      "reopen.hide",
      "reopen.offer",
      "reopen.welcomeFixed",
      "reopen.welcomePercent",
    ]);
    for (const [, text] of [
      ...leaves(es.promoModal),
      ...leaves(en.promoModal),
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

  test("the chip beside the code says the figure alone; the whole phrase is the pill's", () => {
    expect(es.promoModal.chipPercent).toBe("{value} %");
    expect(en.promoModal.chipPercent).toBe("{value}%");
    expect(es.promoModal.chipFixed).toBe("{amount}");
    expect(en.promoModal.chipFixed).toBe("{amount}");
    // The window hands the chip its own words and the pill the long ones.
    const source = readFileSync(
      join(import.meta.dir, "promo-modal.tsx"),
      "utf8",
    );
    expect(source).toContain("discountLine={chipText}");
    expect(source).toContain('(discountText ?? t("reopen.offer"))');
  });

  test("a link to another site says it opens a new tab, in the visitor's language", () => {
    expect(es.promoModal.newTab).toBe("se abre en una pestaña nueva");
    expect(en.promoModal.newTab).toBe("opens in a new tab");
  });

  test("the button that opens it again: its words when there is no discount, what a screen reader hears before a discount, and the name of its ✕", () => {
    expect(es.promoModal.reopen).toEqual({
      offer: "Ver la oferta",
      context: "Volver a abrir la oferta",
      hide: "No mostrar más",
      welcomePercent: "−{value} % de bienvenida",
      welcomeFixed: "{amount} de bienvenida",
    });
    expect(en.promoModal.reopen).toEqual({
      offer: "See the offer",
      context: "Open the offer again",
      hide: "Don't show again",
      welcomePercent: "−{value}% welcome offer",
      welcomeFixed: "{amount} welcome offer",
    });
  });

  test("the window that asks for an address: the floating button says «−10 % de bienvenida», the words never say «descuento» in the window itself, and the form's own words say what happens next", () => {
    // The owner's text (the document, page 1), copied word for word.
    expect(es.promoModal.reopen.welcomePercent.replace("{value}", "10")).toBe(
      "−10 % de bienvenida",
    );
    for (const text of [
      es.promoModal.capture.successBody,
      es.promoModal.capture.successTitle,
      es.promoModal.capture.consentSuffix,
    ]) {
      expect(text.toLowerCase()).not.toContain("descuento");
    }
    // The same thanks for every address: it says what happens IF it is right.
    expect(es.promoModal.capture.successBody).toContain("Si la dirección");
    expect(en.promoModal.capture.successBody).toContain("If the address");
    // The consent says what the yes is for, and the privacy link's text and
    // the validation sentences are the footer's own (not copied here).
    expect(es.promoModal.capture.consentSuffix).toContain(
      "código de bienvenida",
    );
    const source = readFileSync(
      join(import.meta.dir, "promo-modal.tsx"),
      "utf8",
    );
    for (const key of [
      "consentLabel",
      "privacyPolicy",
      "emailValidationRequired",
      "emailValidationInvalid",
      "consentValidationRequired",
      "errorMessage",
      "dataProtectionToggle",
    ]) {
      expect(source).toContain(`tNews("${key}")`);
      expect((es.newsletter as Record<string, string>)[key]).toBeTruthy();
      expect((en.newsletter as Record<string, string>)[key]).toBeTruthy();
    }
  });

  test("the close button's name is the site's own, in both languages", () => {
    expect(es.close).toBe("Cerrar");
    expect(en.close).toBe("Close");
  });
});
