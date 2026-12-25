import { afterAll, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import esBonus from "../../../messages/es/bonus.json";
import esCommon from "../../../messages/es/common.json";
import esGifts from "../../../messages/es/gifts.json";
import esMethod from "../../../messages/es/method.json";
import esFaqs from "../../../messages/es/serviceFaqs.json";
import esWellness from "../../../messages/es/wellness.json";
import enBonus from "../../../messages/en/bonus.json";
import enCommon from "../../../messages/en/common.json";
import enGifts from "../../../messages/en/gifts.json";
import enMethod from "../../../messages/en/method.json";
import enFaqs from "../../../messages/en/serviceFaqs.json";
import enWellness from "../../../messages/en/wellness.json";
import { METHOD_TREATMENT_ID } from "@/constants/method";
import {
  facialTreatments,
  ivProtocols,
  manualTherapyTreatments,
} from "@/data/services-data";
import { treatmentFaqs } from "@/lib/treatments/faqs";

/**
 * Every treatment's page has its own questions, in both languages, before its
 * closing call (the drainage, which has none, before its vouchers). A new
 * treatment with no questions fails here.
 */

// The views are drawn without a mounted app: the router's hooks are replaced
// and the real module put back afterwards (`mock.module` is process-wide).
const realNavigation = await import("next/navigation");
mock.module("next/navigation", () => ({
  ...realNavigation,
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));
afterAll(() => {
  mock.module("next/navigation", () => realNavigation);
});

const { ServiceDetailView } =
  await import("@/components/sections/wellness/treatment/service-detail-view");
const { MethodTreatmentContent } =
  await import("@/components/sections/method/method-treatment-view");

const MESSAGES = {
  es: {
    bonus: esBonus,
    common: esCommon,
    gifts: esGifts,
    method: esMethod,
    serviceFaqs: esFaqs,
    wellness: esWellness,
  },
  en: {
    bonus: enBonus,
    common: enCommon,
    gifts: enGifts,
    method: enMethod,
    serviceFaqs: enFaqs,
    wellness: enWellness,
  },
};
type Locale = keyof typeof MESSAGES;
const LOCALES: Locale[] = ["es", "en"];

const TREATMENTS = [
  ...manualTherapyTreatments,
  ...facialTreatments,
  ...ivProtocols,
];

const faqsOf = (id: string, locale: Locale) => {
  const messages = MESSAGES[locale].serviceFaqs as Record<string, unknown>;
  return treatmentFaqs(id, (key) => {
    const value = key
      .split(".")
      .reduce<unknown>(
        (node, part) => (node as Record<string, unknown> | undefined)?.[part],
        messages,
      );
    if (typeof value !== "string" || !value.trim())
      throw new Error(`${locale}: serviceFaqs.${key} is missing`);
    return value;
  });
};

/** What no question may say: health promises, a price, a length. */
const FORBIDDEN =
  /inflama|inflammat|hinchaz|swell|swollen|l[ií]quid|\bfluids?\b|toxin|grasa|\bfats?\b|cortisol|detox|retenci|retention|\bcura[rn]?\b|\bcures?\b|\btratar\b|€|\beuros?\b|\d\s*min/i;
/** What the drainage's and Essentia Signature's own documents also rule out. */
const FORBIDDEN_IN: Record<string, RegExp> = {
  [METHOD_TREATMENT_ID]: /salud|health|cl[ií]nic|moviliz|mobili[sz]/i,
  "essentia-signature":
    /ritual|aurum|neceser|wash bag|toiletry|\boro\b|\bgold\b|aloe|peeling|envoltura|\bwrap\b|mascarilla|\bmask\b|protocol/i,
};

const render = (node: ReactNode, locale: Locale) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={MESSAGES[locale]}
      onError={(error) => {
        throw error;
      }}
    >
      {node}
    </NextIntlClientProvider>,
  )
    .replace(/<!-- -->/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&");

describe("the questions of each treatment", () => {
  for (const { id } of TREATMENTS) {
    test(`${id}: five in each language, with nothing it may not say`, () => {
      for (const locale of LOCALES) {
        const faqs = faqsOf(id, locale);
        expect(faqs).toHaveLength(5);
        expect(new Set(faqs.map((f) => f.question)).size).toBe(5);
        for (const { question, answer } of faqs) {
          const text = `${question} ${answer}`;
          expect(`${FORBIDDEN.test(text)}: ${text}`).toBe(`false: ${text}`);
          expect(`${Boolean(FORBIDDEN_IN[id]?.test(text))}: ${text}`).toBe(
            `false: ${text}`,
          );
        }
      }
      // No question is left over in the files and none is Spanish in English.
      expect(
        Object.keys((esFaqs as unknown as Record<string, object>)[id]!),
      ).toHaveLength(4);
      expect(
        Object.keys((enFaqs as unknown as Record<string, object>)[id]!),
      ).toHaveLength(4);
      expect(faqsOf(id, "en")).not.toEqual(faqsOf(id, "es"));
    });
  }

  for (const locale of LOCALES) {
    test(`(${locale}) every page shows them before its closing call`, () => {
      const detail = MESSAGES[locale].wellness.treatments.serviceDetail;
      for (const service of TREATMENTS) {
        const faqs = faqsOf(service.id, locale);
        const isMethod = service.id === METHOD_TREATMENT_ID;
        const html = render(
          isMethod ? (
            <MethodTreatmentContent
              service={service}
              bookingHref="/booking"
              bonusFamily="manual-therapies"
              faqs={faqs}
              plans={[
                {
                  id: "plan",
                  sessions: 5,
                  priceEur: 1,
                  validityDays: 90,
                  tierLabel: service.title,
                },
              ]}
            />
          ) : (
            <ServiceDetailView
              service={service}
              bookingHref="/booking"
              backHref="/"
              faqs={faqs}
            />
          ),
          locale,
        );
        const after = isMethod
          ? MESSAGES[locale].method.treatment.bonusIntro
          : detail.ctaHeading;
        const places = [...faqs.map((f) => f.question), after].map((piece) =>
          html.indexOf(piece),
        );
        expect(
          `${service.id}: ${places.every((at, i) => at > (places[i - 1] ?? -1))}`,
        ).toBe(`${service.id}: true`);
      }
    });
  }

  test("each treatment page marks up the list it shows", () => {
    const SITE = join(import.meta.dir, "../../(site)/[locale]/(page)");
    for (const path of [
      "wellness/manual-therapies",
      "wellness/facial-therapies",
      "medicine/intravenous-therapy",
    ]) {
      const source = readFileSync(join(SITE, path, "[slug]/page.tsx"), "utf8");
      expect(source).toContain("treatmentFaqs(");
      expect(source).toContain("<JsonLd data={faqPageSchema(faqs)} />");
      expect(source.split("faqPageSchema(")).toHaveLength(2);
      expect(source).toContain("faqs={faqs}");
    }
  });
});
