import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import enFaqs from "../../../../messages/en/serviceFaqs.json";
import esFaqs from "../../../../messages/es/serviceFaqs.json";
import enMethod from "../../../../messages/en/method.json";
import esMethod from "../../../../messages/es/method.json";
import enWellness from "../../../../messages/en/wellness.json";
import esWellness from "../../../../messages/es/wellness.json";
import {
  METHOD_TREATMENT_HREF,
  METHOD_TREATMENT_ID,
  METHOD_VIDEO_POSTER,
} from "@/constants/method";
import { serviceFaqs } from "@/data/service-faqs";
import { manualTherapyTreatments, ivProtocols } from "@/data/services-data";

/**
 * The words of the Método Essentia, held to the centre's document of 7
 * December 2026 (`docs/plans/2026-12-07-correcciones-web-source.md`, pages 2
 * and 3): the Spanish is that text word for word, the English follows it, no
 * price is typed, and nothing the centre may not say is said: the method is
 * not presented as clinically validated and promises nothing about health,
 * inflammation, swelling, cortisol, fat or toxins.
 */

const ROOT = join(import.meta.dir, "../../../..");
const SOURCE = readFileSync(
  join(ROOT, "docs/plans/2026-12-07-correcciones-web-source.md"),
  "utf8",
);

/** Every string of a messages file with the path that leads to it. */
const strings = (value: unknown, path = ""): [string, string][] => {
  if (typeof value === "string") return [[path, value]];
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, child]) =>
    strings(child, path ? `${path}.${key}` : key),
  );
};

/** What no text of the method (or of what it is combined with) may say. */
const FORBIDDEN =
  /salud|health|inflamaci|inflammat|hinchaz|swell|swollen|cortisol|toxin|grasa|\bfat\b|detox|retenci|retention|cl[ií]nic|moviliz|mobilis|mobiliz/i;

/**
 * The words that are NOT the document's: the label of the play button and the
 * title of the player, which the document does not give.
 */
const NOT_IN_THE_DOCUMENT = ["block.playVideo", "block.videoTitle"];

describe("method.json", () => {
  test("Spanish and English have the same keys, and the same placeholders in each", () => {
    const es = strings(esMethod);
    const en = strings(enMethod);
    expect(en.map(([key]) => key)).toEqual(es.map(([key]) => key));
    for (const [i, [key, value]] of es.entries()) {
      const braces = (s: string) => s.match(/\{[^}]*\}/g) ?? [];
      expect(`${key}: ${braces(en[i]![1]).join()}`).toBe(
        `${key}: ${braces(value).join()}`,
      );
    }
    for (const [key, value] of [...es, ...en]) {
      expect(`${key}: ${value.trim() !== ""}`).toBe(`${key}: true`);
    }
  });

  test("every Spanish text is the document's, word for word (but the two labels of the player)", () => {
    for (const [key, value] of strings(esMethod)) {
      if (NOT_IN_THE_DOCUMENT.includes(key)) continue;
      expect(`${key}: ${SOURCE.includes(value)}`).toBe(`${key}: true`);
    }
  });

  test("no price or length is written in it", () => {
    for (const [key, value] of [...strings(esMethod), ...strings(enMethod)]) {
      expect(`${key}: ${/€|\beur\b|\beuros?\b|\d+\s*min\b/i.test(value)}`).toBe(
        `${key}: false`,
      );
    }
  });

  test("it says nothing the centre may not say", () => {
    for (const [key, value] of [...strings(esMethod), ...strings(enMethod)]) {
      expect(`${key}: ${FORBIDDEN.test(value)}`).toBe(`${key}: false`);
    }
  });

  test("it says that the method does not replace diagnosis or medical treatment, in both languages", () => {
    expect(esMethod.treatment.note).toContain(
      "No sustituye el diagnóstico ni el tratamiento médico.",
    );
    expect(enMethod.treatment.note).toContain(
      "does not replace diagnosis or medical treatment",
    );
  });

  test("the photosbiomodulation is a complement, not the base", () => {
    const body = esMethod.treatment.methodology.body;
    expect(body).toContain("Cuando procede, complementamos");
    expect(body.indexOf("fotobiomodulación")).toBeGreaterThan(
      body.indexOf("Con el drenaje linfático como base fundamental"),
    );
  });
});

describe("the treatment's own copy follows the method", () => {
  const LANGUAGES = [
    ["es", esMethod, esWellness],
    ["en", enMethod, enWellness],
  ] as const;

  for (const [language, method, wellness] of LANGUAGES) {
    const detail = wellness.treatments.serviceDetail["drenaje-linfatico"];
    const card = wellness.treatments.manualTherapiesCards["drenaje-linfatico"];

    test(`${language}: the common view's copy of the drainage is the same words as its own page`, () => {
      expect(detail.description).toBe(method.treatment.description);
      expect(detail.body).toBe(method.treatment.methodology.body);
      expect(detail.closing).toBe(
        `${method.treatment.quote.origin} ${method.treatment.quote.evolution}`,
      );
      expect(Object.values(detail.highlights)).toEqual(
        Object.values(method.treatment.attributes),
      );
      // The card on the list says what the header says.
      expect(card.description).toBe(method.treatment.description);
    });

    test(`${language}: nothing it may not say, in the card, the page's copy or the IV protocol that combines it`, () => {
      const iv = wellness.treatments.serviceDetail["essentia-iv-signature"];
      for (const [key, value] of [
        ...strings(card, "card"),
        ...strings(detail, "detail"),
        ...strings(iv, "iv"),
      ]) {
        expect(`${key}: ${FORBIDDEN.test(value)}`).toBe(`${key}: false`);
      }
    });
  }

  test("the answer about vouchers, in the service's questions and in the English they come from, says what the document says", () => {
    const answers = [
      esFaqs["manual-therapies"][3].answer,
      enFaqs["manual-therapies"][3].answer,
      serviceFaqs["manual-therapies"]![3]!.answer,
    ];
    for (const answer of answers) {
      expect(`${answer}: ${FORBIDDEN.test(answer)}`).toBe(`${answer}: false`);
    }
    expect(answers[0]).toContain(
      "la continuidad es parte esencial del cuidado",
    );
    expect(answers[1]).toContain("continuity is an essential part of care");
    expect(answers[2]).toBe(answers[1]);
  });

  test("the English fallback copy of the data says nothing it may not say either", () => {
    const entry = manualTherapyTreatments.find(
      (t) => t.id === METHOD_TREATMENT_ID,
    )!;
    for (const value of [
      entry.description,
      entry.body,
      ...entry.highlights.flatMap((h) => [h.title, h.description]),
    ]) {
      expect(`${value}: ${FORBIDDEN.test(value)}`).toBe(`${value}: false`);
    }
    expect(entry.description).toBe(enMethod.treatment.description);
    expect(entry.body).toBe(enMethod.treatment.methodology.body);
    expect(entry.highlights).toEqual(
      Object.values(enMethod.treatment.attributes),
    );
  });

  test("the one protocol that combines it keeps its entry", () => {
    expect(ivProtocols.some((p) => p.id === "essentia-iv-signature")).toBe(
      true,
    );
  });
});

describe("where the method is", () => {
  test("the treatment is an entry of the manual therapies, with a poster that exists", () => {
    expect(
      manualTherapyTreatments.some((t) => t.id === METHOD_TREATMENT_ID),
    ).toBe(true);
    expect(METHOD_TREATMENT_HREF).toBe(
      `/wellness/manual-therapies/${METHOD_TREATMENT_ID}`,
    );
    expect(existsSync(join(ROOT, "public", METHOD_VIDEO_POSTER))).toBe(true);
  });

  const PAGE = readFileSync(
    join(
      ROOT,
      "app/(site)/[locale]/(page)/wellness/manual-therapies/[slug]/page.tsx",
    ),
    "utf8",
  );

  test("the page gives it its own view and every other treatment the common one", () => {
    expect(PAGE).toMatch(
      /service\.id === METHOD_TREATMENT_ID\s*\? MethodTreatmentView\s*: ServiceDetailView/,
    );
    // One element, so the booking address, the way back and the line are the
    // same for both.
    expect(PAGE.split("<View").length - 1).toBe(1);
    expect(PAGE).not.toContain("<ServiceDetailView");
    expect(PAGE.split("/booking?service=").length - 1).toBe(1);
  });

  test("its metadata, breadcrumbs, 404s and service switches are the other treatments' own", () => {
    for (const piece of [
      "export const revalidate = 300;",
      'await isTreatmentHidden("manual-therapies", slug)',
      'await publicServiceState("manual-therapies")',
      'if (!(await isServiceShown("manual-therapies"))) return {};',
      "if (!shown) notFound();",
      "breadcrumbSchema(",
      'treatmentMetaTitle(title, t("manualTherapyMetaSuffix"))',
      'const prices = await listPublicTierPrices("manual-therapies");',
      "const metaLine = cardMeta(",
    ]) {
      expect(`${piece}: ${PAGE.includes(piece)}`).toBe(`${piece}: true`);
    }
  });

  test("the other two families keep their views", () => {
    for (const path of [
      "wellness/facial-therapies/[slug]/page.tsx",
      "medicine/intravenous-therapy/[slug]/page.tsx",
    ]) {
      const source = readFileSync(
        join(ROOT, "app/(site)/[locale]/(page)", path),
        "utf8",
      );
      expect(source).not.toContain("MethodTreatmentView");
    }
  });
});
