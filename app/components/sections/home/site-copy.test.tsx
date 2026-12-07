import { afterAll, describe, expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import esAbout from "../../../../messages/es/about.json";
import esBonus from "../../../../messages/es/bonus.json";
import esCommon from "../../../../messages/es/common.json";
import esHome from "../../../../messages/es/home.json";
import enAbout from "../../../../messages/en/about.json";
import enBonus from "../../../../messages/en/bonus.json";
import enCommon from "../../../../messages/en/common.json";
import enHome from "../../../../messages/en/home.json";

// The sections are drawn without a mounted app: the router's hooks are
// replaced and the real module put back afterwards (`mock.module` is
// process-wide).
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

const { default: Hero } = await import("./hero");
const { default: AboutTeaser } = await import("./about-teaser");
const { default: AboutSection } = await import("../about/about-section");
const { BonusOffer } = await import("../bonus/bonus-offer");

/**
 * The words of the home's hero, of «Sobre nosotros» (the home's block and the
 * page's header) and of the introduction of the bonuses, as the document of
 * 2026-12-07 gives them. The Spanish is copied from it letter for letter; the
 * English is a proposal that Alex reviews before it is published.
 */

type Locale = "es" | "en";
const LOCALES: Locale[] = ["es", "en"];

const MESSAGES = {
  es: { about: esAbout, bonus: esBonus, common: esCommon, home: esHome },
  en: { about: enAbout, bonus: enBonus, common: enCommon, home: enHome },
};

const render = (node: ReactNode, locale: Locale) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={MESSAGES[locale]}
      // A key missing in either language fails the test that draws it.
      onError={(error) => {
        throw error;
      }}
    >
      {node}
    </NextIntlClientProvider>,
  );

/** The text of a piece of markup: tags out, line breaks as spaces. */
const textOf = (html: string) =>
  html
    .replace(/<br\/?>/g, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

const COPY = {
  es: {
    heroHeadline: "La belleza de cuidarte desde dentro",
    heroSubtitle:
      "Un espacio de bienestar integral y cuidado personalizado en Santa Cruz de Tenerife",
    aboutHeadline: "El arte de cuidarte, la esencia de vivir plenamente.",
    aboutBody:
      "Essentia nace de una visión compartida por Yuli y Alex: crear un espacio donde el cuidado del cuerpo y el bienestar formen parte de una filosofía de vida, con una atención personalizada y una visión a largo plazo.",
    bonusIntro:
      "La continuidad es parte esencial del cuidado. Descubre las ventajas de nuestros bonos.",
  },
  en: {
    heroHeadline: "The beauty of caring for yourself from within",
    heroSubtitle:
      "A space for holistic wellbeing and personalised care in Santa Cruz de Tenerife",
    aboutHeadline:
      "The art of caring for yourself, the essence of living fully.",
    aboutBody:
      "Essentia grew out of a vision Yuli and Alex share: to create a space where caring for the body and wellbeing are part of a philosophy of life, with personalised attention and a long-term view.",
    bonusIntro:
      "Continuity is an essential part of care. Discover the advantages of our vouchers.",
  },
};

const PLANS = [
  {
    id: "plan-1",
    sessions: 5,
    priceEur: 450,
    validityDays: 90,
    tierLabel: "Drenaje Linfático Integrativo",
  },
];

describe("the home's hero", () => {
  for (const locale of LOCALES) {
    test(`(${locale}) says the brand phrase and the new subtitle, and no longer says that a space is opening`, () => {
      const html = render(<Hero />, locale);
      const text = textOf(html);
      expect(text).toContain(COPY[locale].heroHeadline);
      expect(text).toContain(COPY[locale].heroSubtitle);
      // The subtitle is the page's <h1>.
      expect(html).toContain(`<h1`);
      expect(textOf(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html)![1]!)).toBe(
        COPY[locale].heroSubtitle,
      );
      for (const old of [
        "Abrimos un nuevo espacio",
        "We're opening a new space",
        "Longevidad",
        "Longevity",
      ]) {
        expect(text).not.toContain(old);
      }
    });
  }
});

describe("«Sobre nosotros»", () => {
  for (const locale of LOCALES) {
    test(`(${locale}) the block of the home has the new headline and text`, () => {
      const text = textOf(render(<AboutTeaser />, locale));
      expect(text).toContain(COPY[locale].aboutHeadline);
      expect(text).toContain(COPY[locale].aboutBody);
    });

    test(`(${locale}) the header of the page has the same headline, over two lines, and the same text`, () => {
      const html = render(<AboutSection />, locale);
      const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html)![1]!;
      expect(textOf(h1)).toBe(COPY[locale].aboutHeadline);
      expect(textOf(html)).toContain(COPY[locale].aboutBody);
    });

    test(`(${locale}) the home and the page say the same thing: one headline, one text`, () => {
      const home = MESSAGES[locale].home.about;
      const hero = MESSAGES[locale].about.hero;
      expect(home.headline).toBe(`${hero.headingLine1} ${hero.headingLine2}`);
      expect(home.body).toBe(hero.body);
    });

    test(`(${locale}) «health with presence» is gone from both`, () => {
      const everything = JSON.stringify([
        MESSAGES[locale].home.about,
        MESSAGES[locale].about.hero,
      ]).toLowerCase();
      for (const old of [
        "salud con presencia",
        "health with presence",
        "bienestar con intención",
        "wellbeing with intention",
        "prevención",
        "prevention",
      ]) {
        expect(everything).not.toContain(old);
      }
    });
  }
});

describe("the introduction of the bonuses", () => {
  for (const locale of LOCALES) {
    test(`(${locale}) is the new sentence, over the plans, which are still read from the database`, () => {
      const html = render(
        <BonusOffer plans={PLANS} family="manual-therapies" slug="x" />,
        locale,
      );
      expect(textOf(html)).toContain(COPY[locale].bonusIntro);
      // The button stays.
      expect(textOf(html)).toContain(MESSAGES[locale].bonus.offer.buy);
      // And nothing typed here has a price: the plan's comes from the row.
      expect(MESSAGES[locale].bonus.offer.intro).not.toMatch(/€|eur/i);
    });
  }

  test("the sentence it replaced is nowhere in the bonus texts", () => {
    for (const messages of [esBonus, enBonus]) {
      expect(JSON.stringify(messages)).not.toContain("varias sesiones");
      expect(JSON.stringify(messages)).not.toContain(
        "several sessions at once",
      );
    }
  });
});
