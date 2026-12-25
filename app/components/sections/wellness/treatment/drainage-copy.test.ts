import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import en from "../../../../../messages/en/wellness.json";
import es from "../../../../../messages/es/wellness.json";

/**
 * "Our methodology" on the page of the lymphatic drainage, kept here too as the
 * copy of the common treatment view. The Spanish is the text of the centre's
 * document of 7 December 2026 (page 2: «Cambiar "Sobre este tratamiento" por
 * "Nuestra metodología"»), which replaces the text approved on 20 November
 * (point 06), and is pinned word for word so it is not reworded by accident;
 * the English is its translation. The last line of the old text, a closing the
 * common view sets apart in bold, is the quote on the method's own page.
 *
 * The method's page (`app/components/sections/method/`) reads the same words
 * from `messages/*\/method.json`; `method-copy.test.ts` holds the two together.
 */

type Detail = { body?: string; closing?: string };
const details = (messages: typeof es) =>
  messages.treatments.serviceDetail as unknown as Record<string, Detail>;
const paragraphs = (body: string | undefined) => (body ?? "").split(/\n{2,}/);

const APPROVED = [
  "El Drenaje Linfático Integrativo — Método Essentia nace de años de estudio, experiencia y evolución profesional en el ámbito del drenaje linfático y las terapias manuales. Con el drenaje linfático como base fundamental, integramos diferentes técnicas manuales, trabajo abdominal y respiración diafragmática, incorporando ejercicios hipopresivos cuando las necesidades individuales así lo requieren. Desde una visión integrativa, tenemos en cuenta la relación entre el sistema linfático, la respiración y el sistema nervioso autónomo. Cada sesión parte de una valoración personalizada, respetando las necesidades, los ritmos y el momento vital de cada persona. Cuando procede, complementamos el trabajo manual con fotobiomodulación mediante luz roja e infrarroja.",
];
const APPROVED_CLOSING =
  "El drenaje linfático es nuestro origen. La integración de técnicas es nuestra evolución.";

describe("the drainage's 'our methodology'", () => {
  const esDrainage = details(es)["drenaje-linfatico"]!;
  const enDrainage = details(en)["drenaje-linfatico"]!;

  test("the Spanish is the approved text, paragraph by paragraph", () => {
    expect(paragraphs(esDrainage.body)).toEqual(APPROVED);
  });

  test("and its last line is the closing, apart from the paragraphs", () => {
    expect(esDrainage.closing).toBe(APPROVED_CLOSING);
    expect(esDrainage.body).not.toContain(APPROVED_CLOSING);
  });

  test("the English follows it paragraph for paragraph, with its own closing", () => {
    expect(paragraphs(enDrainage.body)).toHaveLength(APPROVED.length);
    expect(paragraphs(enDrainage.body)[0]).toStartWith(
      "Integrative Lymphatic Drainage — Essentia Method grows out of",
    );
    expect(enDrainage.closing).toBe(
      "Lymphatic drainage is our origin. The integration of techniques is our evolution.",
    );
    expect(enDrainage.body).not.toContain(enDrainage.closing!);
  });

  test("nothing of the text it replaces is left in either language", () => {
    for (const drainage of [esDrainage, enDrainage]) {
      expect(drainage.body).not.toMatch(
        /la estética empieza en la salud|aesthetics begin with health|Avanzado|Advanced|es el fruto de|is the fruit of/,
      );
    }
  });
});

describe("a closing line is set in bold by the page, for any treatment that has one", () => {
  const VIEW = readFileSync(
    join(import.meta.dir, "service-detail-view.tsx"),
    "utf8",
  );

  test("the page prints it inside <strong>, after the paragraphs, only when there is one", () => {
    expect(VIEW).toContain("t.has(`${service.id}.closing`)");
    expect(VIEW).toMatch(
      /<strong[^>]*>\s*\{t\(`\$\{service\.id\}\.closing`\)\}\s*<\/strong>/,
    );
    expect(VIEW.indexOf(".closing`)")).toBeGreaterThan(
      VIEW.indexOf(".split(/\\n{2,}/)"),
    );
  });

  test("Spanish and English give a closing to the same treatments", () => {
    const withClosing = (messages: typeof es) =>
      Object.entries(details(messages))
        .filter(([, detail]) => typeof detail === "object" && detail.closing)
        .map(([id]) => id)
        .sort();
    expect(withClosing(es)).toEqual(withClosing(en));
    expect(withClosing(es)).toEqual([
      "drenaje-linfatico",
      "essentia-signature",
    ]);
  });
});
