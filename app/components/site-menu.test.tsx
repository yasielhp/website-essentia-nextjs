import { afterAll, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import esCommon from "../../messages/es/common.json";
import esFooter from "../../messages/es/footer.json";
import esHeader from "../../messages/es/header.json";
import esNav from "../../messages/es/nav.json";
import enCommon from "../../messages/en/common.json";
import enFooter from "../../messages/en/footer.json";
import enHeader from "../../messages/en/header.json";
import enNav from "../../messages/en/nav.json";
import { maiMenu } from "@/constants/menu";
import { ALL_SERVICES_ON, type ServiceStates } from "@/lib/services/state";

// The menus are drawn without a mounted app: the router's hooks are replaced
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

const { ServiceStatesProvider } = await import("./service-states");
const { Footer } = await import("./footer");
const { Header } = await import("./header");

/**
 * The header's row and the footer's columns (owner's decision, 2026-12-18, the
 * row the site had before 2026-12-07): Bienestar · Medicina · Experiencias,
 * each a panel of its pages. «Método Essentia» is not an entry of the menu: it
 * is a section of the home page. «Regala Essentia» is a page of Experiencias,
 * the first (owner's decision, 2026-12-25), never a section. What every entry
 * does when a service is off the site is in `service-states.test.tsx`, and
 * what the pages do in `app/lib/services/site-surfaces.test.ts`.
 */

type Locale = "es" | "en";
const LOCALES: Locale[] = ["es", "en"];

const MESSAGES = {
  es: { common: esCommon, footer: esFooter, header: esHeader, nav: esNav },
  en: { common: enCommon, footer: enFooter, header: enHeader, nav: enNav },
};

const NAME = {
  es: {
    wellness: "Bienestar",
    medicine: "Medicina",
    experiences: "Experiencias",
  },
  en: {
    wellness: "Wellness",
    medicine: "Medicine",
    experiences: "Experiences",
  },
};

/** What the menu used to carry and no longer does, in each language. */
const METHOD: Record<Locale, { name: string; link: string }> = {
  es: {
    name: "Método Essentia",
    link: "/es/bienestar/terapias-manuales/drenaje-linfatico",
  },
  en: {
    name: "Essentia Method",
    link: "/wellness/manual-therapies/drenaje-linfatico",
  },
};
/** The gifts' entry under Experiences, in each language. */
const GIFTS: Record<Locale, { name: string; link: string }> = {
  es: { name: "Regala Essentia", link: "/es/regalos" },
  en: { name: "Give Essentia", link: "/gifts" },
};
const EXPERIENCES_LINK: Record<Locale, string> = {
  es: "/es/experiencias",
  en: "/experiences",
};

const HIDDEN = { active: true, visible: false };

const states = (over: Partial<ServiceStates> = {}): ServiceStates => ({
  ...ALL_SERVICES_ON,
  ...over,
});

const render = (
  node: ReactNode,
  locale: Locale = "es",
  given: ServiceStates = ALL_SERVICES_ON,
) =>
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
      <ServiceStatesProvider states={given}>{node}</ServiceStatesProvider>
    </NextIntlClientProvider>,
  );

const hrefs = (html: string) =>
  [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]!);

/** The header's row on a desktop: the `<nav>` that is hidden below `md`. */
function desktopRow(html: string): string {
  const start = html.indexOf('<nav class="hidden md:flex">');
  expect(start).toBeGreaterThan(-1);
  return html.slice(start, html.indexOf("</nav>", start));
}

/** The entries of the row, one `<li>` each. */
const rowEntries = (row: string) => row.split("<li ").slice(1);

/**
 * The name of a link of the row: the animated link keeps it, whole, in a
 * `sr-only` span (what a screen reader reads) and draws the letters apart.
 */
const nameOf = (entry: string) =>
  /<span class="sr-only">(.*?)<\/span>/.exec(entry)?.[1];

/** The phone's menu: its container is the one that is `md:hidden`. */
function mobileMenu(html: string): string {
  const start = html.indexOf('md:hidden" style="height:0');
  expect(start).toBeGreaterThan(-1);
  return html.slice(start);
}

/** The phone's `<nav>` rows, whole. */
const mobileRows = (html: string) =>
  mobileMenu(html)
    .split("<nav ")
    .slice(1)
    .map((row) => row.slice(0, row.indexOf("</nav>")));

describe("the menu's sections", () => {
  test("the header's row is Wellness, Medicine, Experiences; Essentia is not in it", () => {
    expect(
      maiMenu.filter((section) => section.topMenu).map((s) => s.name),
    ).toEqual(["Wellness", "Medicine", "Experiences"]);
    // Essentia is still a section of the menu (the footer lists it).
    expect(maiMenu.map((section) => section.name)).toContain("Essentia");
  });

  test("neither the method nor the gifts are a section: one is on the home page, the other a page of Experiences", () => {
    const hrefs = maiMenu.map((section) => section.href);
    expect(hrefs).not.toContain("/wellness/manual-therapies/drenaje-linfatico");
    expect(hrefs).not.toContain("/gifts");
    const names = maiMenu.map((section) => section.name);
    expect(names).not.toContain("Essentia Method");
    expect(names).not.toContain("Gifts");
    // A link is a page and nothing else: it has no pages under it.
    for (const section of maiMenu.filter((s) => s.link)) {
      expect(section.itemMenu).toEqual([]);
    }
  });

  test("Experiences is back in the header with its pages", () => {
    const experiences = maiMenu.find(
      (section) => section.href === "/experiences",
    );
    expect(experiences?.topMenu).toBe(true);
    expect(experiences?.link).toBe(false);
    expect(experiences?.itemMenu.map((item) => item.href)).toEqual([
      "/gifts",
      "/experiences/education-programs",
      "/experiences/running-club",
    ]);
  });

  test("the gifts' entry hangs from the on-sale switch: off, their page answers 404", () => {
    const source = readFileSync(
      join(import.meta.dir, "../constants/menu.tsx"),
      "utf8",
    );
    expect(source).toMatch(
      /\.\.\.\(GIFTS_ON_SALE\s*\?\s*\[\s*\{\s*itemName: "Give Essentia",\s*href: "\/gifts",/,
    );
    // It can be bought now, so it is not announced as "coming soon".
    const gifts = maiMenu
      .flatMap((section): { href: string }[] => section.itemMenu)
      .filter((item) => item.href === "/gifts");
    expect(gifts).toHaveLength(1);
    expect(gifts[0]).not.toHaveProperty("comingSoon");
  });
});

describe("the header", () => {
  for (const locale of LOCALES) {
    const names = NAME[locale];

    test(`(${locale}) the row is ${names.wellness}, ${names.medicine}, ${names.experiences}, each a section that opens its panel`, () => {
      const entries = rowEntries(desktopRow(render(<Header />, locale)));
      expect(entries.map(nameOf)).toEqual([
        names.wellness,
        names.medicine,
        names.experiences,
      ]);
      // A section that opens a panel draws a chevron after its name.
      for (const entry of entries) expect(entry).toContain("<svg");
      const experiences = entries.find(
        (entry) => nameOf(entry) === names.experiences,
      )!;
      expect(hrefs(experiences)).toEqual([EXPERIENCES_LINK[locale]]);
    });

    test(`(${locale}) on a phone the same three, in the same order, each an accordion`, () => {
      const rows = mobileRows(render(<Header />, locale));
      const at = (name: string) =>
        rows.findIndex((row) => row.includes(`>${name}<`));
      expect(at(names.wellness)).toBeGreaterThan(-1);
      expect(at(names.medicine)).toBeGreaterThan(at(names.wellness));
      expect(at(names.experiences)).toBeGreaterThan(at(names.medicine));
      for (const name of [names.wellness, names.medicine, names.experiences]) {
        expect(rows[at(name)]).toContain("<button");
      }
    });

    test(`(${locale}) no word of «Método Essentia» and no link to its page, on a desktop or a phone`, () => {
      const html = render(<Header />, locale);
      expect(html).not.toContain(METHOD[locale].name);
      expect(hrefs(html)).not.toContain(METHOD[locale].link);
    });

    test(`(${locale}) «${GIFTS[locale].name}» is under ${names.experiences} on a phone, first, and links to the gifts page`, () => {
      const row = mobileRows(render(<Header />, locale)).find((r) =>
        r.includes(`>${names.experiences}<`),
      )!;
      expect(row).toContain(GIFTS[locale].name);
      expect(hrefs(row)[0]).toBe(GIFTS[locale].link);
    });

    test(`(${locale}) with the manual therapies off the site the row keeps its three sections`, () => {
      const html = render(
        <Header />,
        locale,
        states({ "manual-therapies": HIDDEN }),
      );
      expect(rowEntries(desktopRow(html)).map(nameOf)).toEqual([
        names.wellness,
        names.medicine,
        names.experiences,
      ]);
    });
  }
});

describe("the footer", () => {
  for (const locale of LOCALES) {
    const names = NAME[locale];

    test(`(${locale}) Experiences is a column, with its pages and the members' sign-in`, () => {
      const links = hrefs(render(<Footer />, locale));
      expect(render(<Footer />, locale)).toContain(`>${names.experiences}<`);
      expect(links).toContain(
        locale === "es"
          ? "/es/experiencias/programas-educativos"
          : "/experiences/education-programs",
      );
      expect(links).toContain(
        locale === "es"
          ? "/es/experiencias/running-club"
          : "/experiences/running-club",
      );
      expect(links).toContain(locale === "es" ? "/es/sign-in" : "/sign-in");
    });

    test(`(${locale}) its columns are the ones it had, in the same order`, () => {
      const html = render(<Footer />, locale);
      const order = [
        names.wellness,
        names.medicine,
        names.experiences,
        "Essentia",
      ].map((name) => html.indexOf(`>${name}<`));
      expect(order.every((index) => index > -1)).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
    });

    test(`(${locale}) the method is nowhere, and «${GIFTS[locale].name}» is a page of ${names.experiences}, on a desktop and on a phone`, () => {
      const html = render(<Footer />, locale);
      expect(html).not.toContain(METHOD[locale].name);
      const links = hrefs(html);
      const gifts = links.filter((link) => link === GIFTS[locale].link);
      expect(gifts).toHaveLength(2);
      // Right before the other pages of its section.
      expect(links[links.indexOf(GIFTS[locale].link) + 1]).toBe(
        locale === "es"
          ? "/es/experiencias/programas-educativos"
          : "/experiences/education-programs",
      );
    });
  }
});

describe("the names of the entries", () => {
  test("Experiences is called Experiences in both of its keys; the method has no name here and the gifts only one of a page", () => {
    expect(esNav.community).toBe("Experiencias");
    expect(esNav.cards.community.title).toBe("Experiencias");
    expect(enNav.community).toBe("Experiences");
    expect(enNav.cards.community.title).toBe("Experiences");
    for (const nav of [esNav, enNav]) {
      expect(nav).not.toHaveProperty("method");
      expect(nav).not.toHaveProperty("gifts");
    }
    expect(esNav.items.community.gifts).toBe(GIFTS.es.name);
    expect(esNav.cards.gifts.title).toBe(GIFTS.es.name);
    expect(enNav.items.community.gifts).toBe(GIFTS.en.name);
    expect(enNav.cards.gifts.title).toBe(GIFTS.en.name);
  });

  test("both languages have the same keys, so a name can never be drawn raw in one of them", () => {
    const keys = (value: unknown, prefix = ""): string[] =>
      value && typeof value === "object"
        ? Object.entries(value).flatMap(([key, inner]) =>
            keys(inner, `${prefix}${key}.`),
          )
        : [prefix];
    expect(keys(esNav).sort()).toEqual(keys(enNav).sort());
  });
});
