import { describe, expect, test } from "bun:test";
import es from "../../../../../messages/es/dashboard.json";
import en from "../../../../../messages/en/dashboard.json";
import { PAY_LINK_BLOCKERS } from "../new/pay-link";

/**
 * The words of the payment link (point 2.5): the same keys in both languages,
 * the same placeholders in each, and a sentence for every reason the switch
 * can give. The error sentences have their own test next to the code that
 * picks them (`payment-link-reply.test.ts`).
 */

type Tree = { [key: string]: string | Tree };

function flatten(node: Tree, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(node)) {
    const path = `${prefix}${key}`;
    if (typeof value === "string") out[path] = value;
    else Object.assign(out, flatten(value, `${path}.`));
  }
  return out;
}

const esLink = flatten(es.bookings.payLink as Tree);
const enLink = flatten(en.bookings.payLink as Tree);

/** The names inside `{…}`, ICU's own words (`select`, `plural`) left out. */
const placeholders = (text: string): string[] =>
  [...text.matchAll(/\{(\w+)(?:,|\})/g)].map((m) => m[1]!).sort();

describe("the payment link's words", () => {
  test("both languages have the same keys", () => {
    expect(Object.keys(esLink).sort()).toEqual(Object.keys(enLink).sort());
    expect(Object.keys(esLink).length).toBeGreaterThan(30);
  });

  test("every text is written, and Spanish and English differ", () => {
    for (const key of Object.keys(esLink)) {
      expect(esLink[key]!.trim().length).toBeGreaterThan(0);
      expect(enLink[key]!.trim().length).toBeGreaterThan(0);
      expect({ key, same: esLink[key] === enLink[key] }).toEqual({
        key,
        same: false,
      });
    }
  });

  test("the same placeholders in each language", () => {
    for (const key of Object.keys(esLink)) {
      expect({ key, names: placeholders(esLink[key]!) }).toEqual({
        key,
        names: placeholders(enLink[key]!),
      });
    }
    // And the ones the screens pass.
    expect(placeholders(esLink["panel.validUntil"]!)).toEqual(["date", "time"]);
    expect(placeholders(esLink["card.held"]!)).toEqual(["date", "time"]);
    expect(placeholders(esLink["card.expired"]!)).toEqual(["date", "time"]);
    expect(placeholders(esLink["result.reason"]!)).toEqual(["reason"]);
    expect(placeholders(esLink["panel.viewedIn"]!)).toEqual(["language"]);
  });

  test("the switch says why for every reason it can give", () => {
    for (const blocker of PAY_LINK_BLOCKERS) {
      expect(esLink[`switch.blocked.${blocker}`]).toBeDefined();
      expect(enLink[`switch.blocked.${blocker}`]).toBeDefined();
    }
  });

  test("the language line has both branches", () => {
    expect(esLink["panel.viewedIn"]).toContain("español");
    expect(esLink["panel.viewedIn"]).toContain("inglés");
    expect(enLink["panel.viewedIn"]).toContain("Spanish");
    expect(enLink["panel.viewedIn"]).toContain("English");
  });

  test("the history names the entry a link writes", () => {
    for (const messages of [es, en]) {
      expect(
        (messages.bookings.detail.history.events as Record<string, string>)[
          "payment_link"
        ],
      ).toBeTruthy();
    }
  });

  test("the copy is the owner's: the spec's switch and button texts", () => {
    expect(esLink["switch.label"]).toBe("Cobrar por enlace de pago");
    expect(esLink["switch.hint"]).toBe(
      "La reserva queda pendiente de pago y se genera un enlace de 24 horas para enviárselo a la clienta. Solo en el centro.",
    );
    expect(esLink["panel.copy"]).toBe("Copiar enlace");
    expect(esLink["result.title"]).toBe("Reserva creada, pendiente de pago");
    expect(esLink["result.goToBooking"]).toBe("Ir a la reserva");
    expect(esLink["card.title"]).toBe("Enlace de pago");
    expect(esLink["card.generateNew"]).toBe("Generar enlace nuevo (24 h)");
    expect(enLink["switch.label"]).toBe("Charge by payment link");
  });
});
