import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import en from "../../../../../messages/en/wellness.json";
import es from "../../../../../messages/es/wellness.json";
import { manualTherapyTreatments } from "@/data/services-data";

/**
 * The words of Essentia Signature, held to the centre's document of 7 December
 * 2026 (page 4, sent again by the owner on 25 December): the Spanish is that
 * text word for word and the English follows it. The document also says what
 * may not be published: no "ritual", no Aurum Cream, no toiletry bag, neither
 * the technical protocol nor a list of the manoeuvres, and the words name no
 * length (the card states it).
 */

const ID = "essentia-signature";
const SOURCE = readFileSync(
  join(
    import.meta.dir,
    "../../../../../docs/plans/2026-12-07-correcciones-web-source.md",
  ),
  "utf8",
);

const LANGUAGES = { es, en } as const;
const detail = (messages: typeof es) => messages.treatments.serviceDetail[ID];
const card = (messages: typeof es) =>
  messages.treatments.manualTherapiesCards[ID];

const strings = (value: unknown): string[] =>
  typeof value === "string"
    ? [value]
    : Object.values(value as object).flatMap(strings);

const shape = (value: unknown, path = ""): string[] =>
  typeof value === "string"
    ? [path]
    : Object.entries(value as object).flatMap(([key, child]) =>
        shape(child, `${path}.${key}`),
      );

/** What the document asks to take out, in both languages. */
const NOT_PUBLISHED =
  /ritual|aurum|neceser|wash bag|toiletry|\boro\b|\bgold\b|aloe|peeling|envoltura|\bwrap\b|mascarilla|\bmask\b|protocol|150|\bmin/i;

describe("Essentia Signature", () => {
  test("the Spanish is the document's text, paragraph by paragraph", () => {
    const words = detail(es);
    for (const text of [
      words.description,
      words.aboutHeading,
      ...words.body.split("\n\n"),
      words.closing,
      words.highlightsHeading,
      words.seal.label,
      words.seal.text,
      ...Object.values(words.highlights).map((stage) => stage.description),
      ...Object.values(words.highlights).map((stage) => stage.title),
    ]) {
      expect(`${SOURCE.includes(text)}: ${text}`).toBe(`true: ${text}`);
    }
    expect(words.body.split("\n\n")).toHaveLength(4);
    // The card on the list says the same, shorter.
    expect(words.description).toEndWith(card(es).description);
  });

  test("the English has every part of it", () => {
    expect(shape(detail(en))).toEqual(shape(detail(es)));
    expect(detail(en).body.split("\n\n")).toHaveLength(4);
    expect(detail(en).description).toEndWith(card(en).description);
  });

  test("nothing the document asks to take out is left, in either language or in the data", () => {
    const data = manualTherapyTreatments.find(({ id }) => id === ID)!;
    for (const text of [
      ...Object.values(LANGUAGES).flatMap((messages) => [
        ...strings(detail(messages)),
        ...strings(card(messages)),
      ]),
      data.description,
      ...strings(data.highlights),
    ]) {
      expect(`${NOT_PUBLISHED.test(text)}: ${text}`).toBe(`false: ${text}`);
    }
    expect(data.highlights).toHaveLength(3);
  });

  // The owner, 25 December 2026: the site shows the diary's minutes, so the
  // card says the 150 the session takes (the document asked to advertise 120).
  test("the length of its card is the diary's", () => {
    const data = manualTherapyTreatments.find(({ id }) => id === ID)!;
    expect(data.durations).toEqual(["150 min"]);
  });
});
