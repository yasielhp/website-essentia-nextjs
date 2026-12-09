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
 * The header's row and the footer's columns (owner's decision, 2026-12-07):
 * Bienestar · Método Essentia · Medicina in the header, with «Método Essentia»
 * a plain link to the page of the Drenaje Linfático Integrativo; «Experiencias»
 * left the header and stays in the footer, with its pages and its member
 * login. What every other entry does when a service is off the site is in
 * `service-states.test.tsx`, and what the pages do in
 * `app/lib/services/site-surfaces.test.ts`.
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
    method: "Método Essentia",
    medicine: "Medicina",
    experiences: "Experiencias",
  },
  en: {
    wellness: "Wellness",
    method: "Essentia Method",
    medicine: "Medicine",
    experiences: "Experiences",
  },
};

/** The page of the Drenaje Linfático Integrativo, as each language's link. */
const METHOD_LINK: Record<Locale, string> = {
  es: "/es/bienestar/terapias-manuales/drenaje-linfatico",
  en: "/wellness/manual-therapies/drenaje-linfatico",
};
const EXPERIENCES_LINK: Record<Locale, string> = {
  es: "/es/experiencias",
  en: "/experiences",
};

const NOT_BOOKABLE = { active: false, visible: true };
const HIDDEN = { active: true, visible: false };

const states = (over: Partial<ServiceStates> = {}): ServiceStates => ({
  ...ALL_SERVICES_ON,
  ...over,
});

const render = (
  node: ReactNode,
  locale: Locale = "es",
  given: ServiceStates = ALL_SERVICES_ON,
  methodShown = true,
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
      <ServiceStatesProvider states={given} methodShown={methodShown}>
        {node}
      </ServiceStatesProvider>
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
  test("the Essentia Method sits between Wellness and Medicine in the header's row; Experiences and Essentia are not in it", () => {
    const row = maiMenu
      .filter((section) => section.topMenu)
      .map((section) => section.name);
    expect(row.indexOf("Wellness")).toBeGreaterThan(-1);
    expect(row.indexOf("Essentia Method")).toBeGreaterThan(
      row.indexOf("Wellness"),
    );
    expect(row.indexOf("Medicine")).toBeGreaterThan(
      row.indexOf("Essentia Method"),
    );
    expect(row).not.toContain("Experiences");
    expect(row).not.toContain("Essentia");
    // They are still sections of the menu (the footer lists them).
    const names = maiMenu.map((section) => section.name);
    expect(names).toContain("Experiences");
    expect(names).toContain("Essentia");
  });

  test("the method is ONE page: a link with nothing under it, to the treatment's own address", () => {
    const method = maiMenu.find(
      (section) => section.name === "Essentia Method",
    );
    expect(method?.link).toBe(true);
    expect(method?.itemMenu).toEqual([]);
    expect(method?.href).toBe("/wellness/manual-therapies/drenaje-linfatico");
    // A link is a page and nothing else: it has no pages under it.
    for (const section of maiMenu.filter((s) => s.link)) {
      expect(section.itemMenu).toEqual([]);
    }
  });

  test("Experiences keeps its pages: it left the header, not the site", () => {
    const experiences = maiMenu.find(
      (section) => section.href === "/experiences",
    );
    expect(experiences?.itemMenu.map((item) => item.href)).toEqual([
      "/experiences/education-programs",
      "/experiences/running-club",
    ]);
  });
});

describe("the header", () => {
  for (const locale of LOCALES) {
    const names = NAME[locale];

    test(`(${locale}) ${names.method} is between ${names.wellness} and ${names.medicine} in the row, and Experiences is no longer in it`, () => {
      const row = desktopRow(render(<Header />, locale));
      const shown = rowEntries(row).map(nameOf);
      expect(shown.indexOf(names.wellness)).toBeGreaterThan(-1);
      expect(shown.indexOf(names.method)).toBeGreaterThan(
        shown.indexOf(names.wellness),
      );
      expect(shown.indexOf(names.medicine)).toBeGreaterThan(
        shown.indexOf(names.method),
      );
      expect(row).not.toContain(names.experiences);
      expect(hrefs(row)).not.toContain(EXPERIENCES_LINK[locale]);
    });

    test(`(${locale}) the method's entry goes straight to the page of the Drenaje Linfático Integrativo, in the reader's language, with no panel to open`, () => {
      const entries = rowEntries(desktopRow(render(<Header />, locale)));
      const entry = (name: string) =>
        entries.find((candidate) => nameOf(candidate) === name)!;
      expect(hrefs(entry(names.method))).toEqual([METHOD_LINK[locale]]);
      // A section that opens a panel draws a chevron after its name; this one
      // is a link and draws nothing.
      expect(entry(names.method)).not.toContain("<svg");
      expect(entry(names.wellness)).toContain("<svg");
      expect(entry(names.medicine)).toContain("<svg");
    });

    test(`(${locale}) on a phone it is a row that links to the page, not an accordion with nothing in it`, () => {
      const rows = mobileRows(render(<Header />, locale));
      const method = rows.find((row) => row.includes(`>${names.method}<`));
      expect(method).toBeDefined();
      expect(hrefs(method!)).toEqual([METHOD_LINK[locale]]);
      // An accordion's header is a button; this row has none.
      expect(method).not.toContain("<button");
      // Its neighbours still are accordions, in the row's order.
      const at = (name: string) =>
        rows.findIndex((row) => row.includes(`>${name}<`));
      expect(at(names.wellness)).toBeGreaterThan(-1);
      expect(at(names.method)).toBeGreaterThan(at(names.wellness));
      expect(at(names.medicine)).toBeGreaterThan(at(names.method));
      expect(rows[at(names.wellness)]).toContain("<button");
      expect(rows[at(names.medicine)]).toContain("<button");
      // Experiences is not on the phone's menu either.
      expect(mobileMenu(render(<Header />, locale))).not.toContain(
        names.experiences,
      );
    });

    test(`(${locale}) with the manual therapies off the site the method goes too: its page is under them and would answer 404`, () => {
      const html = render(
        <Header />,
        locale,
        states({ "manual-therapies": HIDDEN }),
      );
      const shown = rowEntries(desktopRow(html)).map(nameOf);
      expect(shown).toContain(names.wellness);
      expect(shown).toContain(names.medicine);
      expect(shown).not.toContain(names.method);
      expect(hrefs(html)).not.toContain(METHOD_LINK[locale]);
      expect(html).not.toContain(names.method);
      // One row fewer on the phone than with everything on.
      expect(mobileRows(html)).toHaveLength(
        mobileRows(render(<Header />, locale)).length - 1,
      );
    });

    test(`(${locale}) with the method's own treatment hidden (its session type switched off) the entry goes: its page answers 404`, () => {
      const html = render(<Header />, locale, ALL_SERVICES_ON, false);
      const shown = rowEntries(desktopRow(html)).map(nameOf);
      expect(shown).toContain(names.wellness);
      expect(shown).toContain(names.medicine);
      expect(shown).not.toContain(names.method);
      expect(hrefs(html)).not.toContain(METHOD_LINK[locale]);
      expect(mobileRows(html)).toHaveLength(
        mobileRows(render(<Header />, locale)).length - 1,
      );
      // The footer draws the same menu.
      expect(
        hrefs(render(<Footer />, locale, ALL_SERVICES_ON, false)),
      ).not.toContain(METHOD_LINK[locale]);
    });

    test(`(${locale}) another service off the site leaves it where it is, and so does one that only cannot be booked`, () => {
      for (const given of [
        states({ "facial-therapies": HIDDEN }),
        states({ "intravenous-therapy": HIDDEN }),
        states({ "manual-therapies": NOT_BOOKABLE }),
      ]) {
        const html = render(<Header />, locale, given);
        expect(hrefs(desktopRow(html))).toContain(METHOD_LINK[locale]);
        expect(hrefs(mobileMenu(html))).toContain(METHOD_LINK[locale]);
      }
    });
  }
});

describe("the footer", () => {
  for (const locale of LOCALES) {
    const names = NAME[locale];

    test(`(${locale}) Experiences is still a column, with its pages and the members' sign-in`, () => {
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

    test(`(${locale}) the method is not a column of the footer: it is one page, and the manual therapies list its card`, () => {
      expect(render(<Footer />, locale)).not.toContain(`>${names.method}<`);
    });

    test(`(${locale}) with the manual therapies off the site Experiences is untouched`, () => {
      const html = render(
        <Footer />,
        locale,
        states({ "manual-therapies": HIDDEN }),
      );
      expect(html).toContain(`>${names.experiences}<`);
      expect(hrefs(html)).not.toContain(METHOD_LINK[locale]);
    });
  }
});

describe("the names of the entries", () => {
  test("«Método Essentia» and «Essentia Method» exist, and Experiences is called Experiences again in both of its keys", () => {
    expect(esNav.method).toBe("Método Essentia");
    expect(enNav.method).toBe("Essentia Method");
    expect(esNav.community).toBe("Experiencias");
    expect(esNav.cards.community.title).toBe("Experiencias");
    expect(enNav.community).toBe("Experiences");
    expect(enNav.cards.community.title).toBe("Experiences");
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

  test("the header's lookup of names knows the method's address, so its name is translated and not the English one of the menu's data", () => {
    const source = readFileSync(join(import.meta.dir, "header.tsx"), "utf8");
    expect(source).toContain('[METHOD_HREF]: "method"');
  });
});

/**
 * «Regala Essentia» (owner's decision, 2026-12-07): the fourth entry of the
 * header, drawn ONLY while the gifts are shown. `giftsShown()` reads a server
 * environment variable, so the two layouts ask it on the server and hand the
 * boolean to the provider (`site-surfaces.test.ts` pins that); here it is the
 * provider's `giftsShown` prop.
 */
describe("«Regala Essentia»", () => {
  const GIFTS_NAME: Record<Locale, string> = {
    es: "Regala Essentia",
    en: "Give Essentia",
  };
  const GIFTS_LINK: Record<Locale, string> = {
    es: "/es/regalos",
    en: "/gifts",
  };

  const renderWith = (
    node: ReactNode,
    locale: Locale,
    giftsShown: boolean,
    given: ServiceStates = ALL_SERVICES_ON,
  ) =>
    renderToStaticMarkup(
      <NextIntlClientProvider
        locale={locale}
        timeZone="Atlantic/Canary"
        messages={MESSAGES[locale]}
        onError={(error) => {
          throw error;
        }}
      >
        <ServiceStatesProvider states={given} giftsShown={giftsShown}>
          {node}
        </ServiceStatesProvider>
      </NextIntlClientProvider>,
    );

  test("it is one page, a link with nothing under it, after Medicine and before the sections that are not in the header's row", () => {
    const row = maiMenu.filter((section) => section.topMenu);
    expect(row.map((section) => section.name)).toEqual([
      "Wellness",
      "Essentia Method",
      "Medicine",
      "Gifts",
    ]);
    const gifts = maiMenu.find((section) => section.name === "Gifts");
    expect(gifts?.link).toBe(true);
    expect(gifts?.itemMenu).toEqual([]);
    expect(gifts?.href).toBe("/gifts");
  });

  test("its address is a route of the site, so the navigation's link gives each language its own", async () => {
    const { routing } = await import("../../i18n/routing");
    expect(routing.pathnames["/gifts"]).toEqual({
      en: "/gifts",
      es: "/regalos",
    });
  });

  for (const locale of LOCALES) {
    const names = NAME[locale];
    const gifts = GIFTS_NAME[locale];

    test(`(${locale}) on: ${gifts} is the fourth entry of the row, a plain link to the gifts page, in the order Wellness, Method, Medicine, Gifts`, () => {
      const row = desktopRow(renderWith(<Header />, locale, true));
      const shown = rowEntries(row).map(nameOf);
      expect(shown).toEqual([
        names.wellness,
        names.method,
        names.medicine,
        gifts,
      ]);
      const entry = rowEntries(row).find((e) => nameOf(e) === gifts)!;
      expect(hrefs(entry)).toEqual([GIFTS_LINK[locale]]);
      expect(entry).not.toContain("<svg");
    });

    test(`(${locale}) on: on a phone it is a row that links to the page, after Medicine`, () => {
      const rows = mobileRows(renderWith(<Header />, locale, true));
      const at = (name: string) =>
        rows.findIndex((row) => row.includes(`>${name}<`));
      expect(at(gifts)).toBeGreaterThan(at(names.medicine));
      const row = rows[at(gifts)]!;
      expect(hrefs(row)).toEqual([GIFTS_LINK[locale]]);
      expect(row).not.toContain("<button");
    });

    test(`(${locale}) off, which is what a menu with no provider is: no entry, no word and no link to a page that would answer 404`, () => {
      for (const html of [
        renderWith(<Header />, locale, false),
        render(<Header />, locale),
      ]) {
        const shown = rowEntries(desktopRow(html)).map(nameOf);
        expect(shown).toEqual([names.wellness, names.method, names.medicine]);
        expect(html).not.toContain(gifts);
        expect(hrefs(html)).not.toContain(GIFTS_LINK[locale]);
        expect(hrefs(mobileMenu(html))).not.toContain(GIFTS_LINK[locale]);
      }
    });

    test(`(${locale}) a service off the site does not take it away, and it is not a column of the footer either way`, () => {
      const html = renderWith(
        <Header />,
        locale,
        true,
        states({ "manual-therapies": HIDDEN, "facial-therapies": HIDDEN }),
      );
      expect(rowEntries(desktopRow(html)).map(nameOf)).toContain(gifts);
      for (const on of [true, false]) {
        expect(renderWith(<Footer />, locale, on)).not.toContain(`>${gifts}<`);
      }
    });
  }

  test("its names exist in both languages", () => {
    expect(esNav.gifts).toBe("Regala Essentia");
    expect(enNav.gifts).toBe("Give Essentia");
  });

  test("the header's lookup of names knows its address", () => {
    const source = readFileSync(join(import.meta.dir, "header.tsx"), "utf8");
    expect(source).toContain('[GIFTS_MENU_HREF]: "gifts"');
  });
});
