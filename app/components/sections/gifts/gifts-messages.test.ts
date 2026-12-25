import { describe, expect, test } from "bun:test";
import enGifts from "../../../../messages/en/gifts.json";
import esGifts from "../../../../messages/es/gifts.json";
import {
  facialTreatments,
  ivProtocols,
  manualTherapyTreatments,
} from "@/data/services-data";
import { META_DESCRIPTION_MAX, META_TITLE_MAX } from "@/lib/seo";
import { GROUP_ORDER } from "./catalog-model";
import type { GiftCheckoutError } from "./checkout";
import { GIFT_STEPS, type GiftErrorKey } from "./form-model";

/**
 * The copy of the gifts page. The source document's words are copied as they
 * are (the tests below pin them letter for letter), everything else is a short
 * neutral line the team reviews, and nothing in it may be a price, a health
 * claim or something the markup parser would read as a tag.
 */

type Tree = { [key: string]: string | Tree };

const flatten = (tree: Tree, prefix = ""): Record<string, string> =>
  Object.entries(tree).reduce<Record<string, string>>((all, [key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof value === "string"
      ? { ...all, [path]: value }
      : { ...all, ...flatten(value, path) };
  }, {});

const ES = flatten(esGifts as Tree);
const EN = flatten(enGifts as Tree);

/** The `{name}` and `{count, plural, …}` arguments a message names. */
const argumentsOf = (message: string): string[] =>
  [...message.matchAll(/\{(\w+)\s*[,}]/g)].map((m) => m[1]!).sort();

describe("both languages", () => {
  test("have the same keys", () => {
    expect(Object.keys(EN).sort()).toEqual(Object.keys(ES).sort());
  });

  test("name the same arguments in every message", () => {
    for (const key of Object.keys(ES)) {
      expect(`${key}: ${argumentsOf(EN[key]!)}`).toBe(
        `${key}: ${argumentsOf(ES[key]!)}`,
      );
    }
  });

  test("have no empty message", () => {
    for (const [key, message] of [
      ...Object.entries(ES),
      ...Object.entries(EN),
    ]) {
      expect(`${key}: ${message.trim().length > 0}`).toBe(`${key}: true`);
    }
  });
});

describe("what the copy may not say", () => {
  const ALL = [...Object.entries(ES), ...Object.entries(EN)];

  test("no price is typed: they come from the catalogue", () => {
    for (const [key, message] of ALL) {
      expect(`${key}: ${/€|\bEUR\b|\beuros?\b|\d\s?\$/i.test(message)}`).toBe(
        `${key}: false`,
      );
    }
  });

  test("nothing speaks of health, or promises what a treatment does to the body", () => {
    const claim =
      /salud|health|cl[ií]nic|medic|m[eé]dic|cortisol|inflam|toxin|t[oó]xic|grasa|\bfat\b|cura\b|\bcure\b/i;
    for (const [key, message] of ALL) {
      expect(`${key}: ${claim.test(message)}`).toBe(`${key}: false`);
    }
  });

  test("no angle brackets: the message parser would read them as tags", () => {
    for (const [key, message] of ALL) {
      expect(`${key}: ${/[<>]/.test(message)}`).toBe(`${key}: false`);
    }
  });
});

describe("the head of the page", () => {
  test("the words the owner chose (2026-12-25), in Spanish, letter for letter", () => {
    expect(esGifts.header.title).toBe("Regala bienestar.");
    expect(esGifts.header.tagline).toBe(
      "Elige un tratamiento, escribe tu dedicatoria y enviaremos la tarjeta por correo el día que prefieras.",
    );
    expect(esGifts.meta.description).toBe(
      "Regala un tratamiento de Essentia con una tarjeta personalizada. Elige el servicio, escribe tu dedicatoria y decide qué día la enviamos por correo.",
    );
  });
});

describe("the source document's words", () => {
  test("the card (pages 5 and 6), in Spanish, letter for letter", () => {
    const c = esGifts.card;
    expect(c.brand).toBe("essentia");
    expect(c.label).toBe("TARJETA REGALO");
    expect(c.to).toBe("Para: {name}");
    expect(c.from).toBe("De: {name}");
    expect(c.toEmpty).toBe("Para: [Nombre]");
    expect(c.fromEmpty).toBe("De: [Nombre]");
    expect(c.messageEmpty).toBe("[Dedicatoria personalizada]");
    expect(c.code).toBe("Código: lo recibirá en su tarjeta");
    expect(c.site).toBe("essentiawellnessclub.com");
    expect(c.copy["essentia-signature"].phrase).toBe(
      "Un tiempo exclusivamente para ti.",
    );
    expect(c.copy["essentia-signature"].description).toBe(
      "{minutes} minutos de cuidado facial, corporal y sensorial.",
    );
  });

  test("the buttons and the groups, in Spanish", () => {
    expect(esGifts.button.treatment).toBe("Regalar tratamiento");
    expect(esGifts.button.experience).toBe("Regalar experiencia");
    expect(esGifts.catalog.meta).toBe("{minutes} min · {price}");
    expect(esGifts.catalog.groups.facial).toBe("Faciales");
    expect(esGifts.catalog.groups.body).toBe("Corporales");
    expect(esGifts.catalog.groups.experience).toBe("Experiencias");
    expect(esGifts.home.title).toBe("Regala tiempo. Regala cuidado.");
  });

  test("there is no amount, no free amount and no physical card anywhere", () => {
    for (const [key, message] of Object.entries(ES)) {
      expect(
        `${key}: ${/importe|saldo|f[ií]sic|caja|postal|recogida/i.test(message)}`,
      ).toBe(`${key}: false`);
    }
  });

  test("the notes that need review keep the sentence the team asked for", () => {
    expect(esGifts.form.dataNote).toBe(
      "El nombre y el correo de la persona que recibe el regalo se usan solo para entregárselo.",
    );
    expect(enGifts.form.dataNote).toBe(
      "The recipient's name and email are used only to deliver the gift.",
    );
  });
});

describe("the page's metadata", () => {
  test("a title and a description within what a search result shows, in both languages", () => {
    expect(META_TITLE_MAX).toBe(65);
    expect(META_DESCRIPTION_MAX).toBe(155);
    for (const copy of [esGifts, enGifts]) {
      expect(copy.meta.title.length).toBeLessThanOrEqual(META_TITLE_MAX);
      expect(copy.meta.description.length).toBeLessThanOrEqual(
        META_DESCRIPTION_MAX,
      );
      expect(copy.meta.title.length).toBeGreaterThan(10);
    }
  });
});

describe("the keys the code builds at run time", () => {
  // A new error added to the type fails here until its words exist.
  const FORM_ERRORS = {
    required: true,
    emailInvalid: true,
    tooLong: true,
    invalidText: true,
    dateInvalid: true,
    chooseTreatment: true,
  } satisfies Record<GiftErrorKey, true>;
  const CHECKOUT_ERRORS = {
    notOnSale: true,
    rateLimited: true,
    notGiftable: true,
    priceChanged: true,
    invalid: true,
    generic: true,
  } satisfies Record<GiftCheckoutError, true>;

  test("every field error and every checkout refusal has its sentence in both languages", () => {
    for (const key of Object.keys(FORM_ERRORS)) {
      expect(ES[`form.errors.${key}`]).toBeTruthy();
      expect(EN[`form.errors.${key}`]).toBeTruthy();
    }
    for (const key of Object.keys(CHECKOUT_ERRORS)) {
      expect(ES[`form.checkoutErrors.${key}`]).toBeTruthy();
      expect(EN[`form.checkoutErrors.${key}`]).toBeTruthy();
    }
    expect(ES["form.errors.consent"]).toBeTruthy();
    expect(EN["form.errors.consent"]).toBeTruthy();
  });

  test("every step has its name and its heading in both languages", () => {
    for (const step of GIFT_STEPS) {
      for (const part of ["steps", "headings"]) {
        expect(ES[`${part}.${step}`]).toBeTruthy();
        expect(EN[`${part}.${step}`]).toBeTruthy();
      }
    }
  });

  test("the groups and the notices that are picked by name exist", () => {
    for (const key of GROUP_ORDER) {
      expect(ES[`catalog.groups.${key}`]).toBeTruthy();
      expect(EN[`catalog.groups.${key}`]).toBeTruthy();
    }
    for (const kind of ["thanks", "cancelled"]) {
      for (const part of ["title", "body"]) {
        expect(ES[`notices.${kind}.${part}`]).toBeTruthy();
        expect(EN[`notices.${kind}.${part}`]).toBeTruthy();
      }
    }
  });

  test("a treatment's words are keyed by a treatment that exists on the site", () => {
    const ids = new Set(
      [...manualTherapyTreatments, ...facialTreatments, ...ivProtocols].map(
        (treatment) => treatment.id,
      ),
    );
    for (const key of Object.keys(ES)) {
      const id = /^card\.copy\.([^.]+)\./.exec(key)?.[1];
      if (!id) continue;
      expect(`${id}: ${ids.has(id)}`).toBe(`${id}: true`);
      // Both parts, in both languages.
      expect(ES[`card.copy.${id}.phrase`]).toBeTruthy();
      expect(ES[`card.copy.${id}.description`]).toBeTruthy();
      expect(EN[`card.copy.${id}.phrase`]).toBeTruthy();
      expect(EN[`card.copy.${id}.description`]).toBeTruthy();
    }
  });
});
