import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { routing } from "../../../../i18n/routing";
import { GIFTS_ON_SALE } from "@/constants/gifts";
import { buildLlmsFullTxt, buildLlmsTxt } from "@/lib/llms";
import { giftReturnUrls } from "@/lib/gifts/urls";
import { staticRoutes, switchedRoutes } from "@/lib/sitemap-data";
import { giftsPath, noticeFromSearch } from "./gift-links";

/**
 * The gifts page's SURFACES, held to the rules of a dark launch: the page is
 * drawn only where the switch says so (and the switch is asked on the server
 * only), what cannot be bought is out of the index and out of both sitemaps
 * and the files for assistants, and nothing the buyer types is kept, logged
 * or sent anywhere but the checkout. The page and the routes are read from
 * their SOURCE, as `site-surfaces.test.ts` reads the services' pages; what the
 * components draw is `gifts-render.test.tsx`.
 */

const APP = join(import.meta.dir, "../../..");
const read = (...path: string[]) => readFileSync(join(APP, ...path), "utf8");
/** The code of a module: its comments say what it must not do, and may name it. */
const code = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const PAGE = "(site)/[locale]/(page)/gifts/page.tsx";

const filesUnder = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return filesUnder(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });

/** Every module of the gifts front end, tests aside. */
const GIFT_FILES = [
  ...filesUnder(join(APP, "components/sections/gifts")),
  ...filesUnder(join(APP, "components/gifts")),
  join(APP, PAGE),
];
const isClient = (source: string) => /^\s*["']use client["']/.test(source);

describe("the route", () => {
  test("is /gifts in English and /regalos in Spanish", () => {
    expect(routing.pathnames["/gifts"]).toEqual({
      en: "/gifts",
      es: "/regalos",
    });
  });
});

describe("where the bank sends the buyer back", () => {
  // The checkout's return addresses (the contract's `giftReturnUrls`) and this
  // page's own reading of them must agree, or a buyer lands on a page that
  // says nothing. Runs against whichever `urls.ts` is in the tree.
  for (const locale of ["es", "en"] as const) {
    test(`${locale}: the success and the cancel address are this page, with the word it reads`, () => {
      const { success, cancel } = giftReturnUrls(locale);
      const base = "http://localhost";
      const thanks = new URL(success, base);
      const cancelled = new URL(cancel, base);
      expect(thanks.pathname).toBe(giftsPath(locale));
      expect(cancelled.pathname).toBe(giftsPath(locale));
      expect(noticeFromSearch(thanks.searchParams.get("gift"))).toBe("thanks");
      expect(noticeFromSearch(cancelled.searchParams.get("gift"))).toBe(
        "cancelled",
      );
    });
  }
});

describe("the page", () => {
  const source = read(PAGE);

  test("answers 404 where the gifts are not shown, before reading anything", () => {
    expect(source).toContain("if (!giftsShown()) notFound();");
    expect(source.indexOf("if (!giftsShown()) notFound();")).toBeLessThan(
      source.indexOf("await giftableTreatments("),
    );
    expect(source).not.toMatch(/\bredirect\(/);
  });

  test("has no title or description of its own while it is a 404", () => {
    const metadata = source.slice(
      source.indexOf("export async function generateMetadata"),
      source.indexOf("export default async function"),
    );
    expect(metadata).toContain("if (!giftsShown()) return {};");
    expect(metadata.indexOf("giftsShown()")).toBeLessThan(
      metadata.indexOf("getTranslations("),
    );
  });

  test("is out of the index while nothing can be bought, links still followed", () => {
    expect(source).toContain(
      "...(giftsOnSale() ? {} : { robots: UNLAUNCHED_ROBOTS })",
    );
    expect(source).toContain(
      'import { UNLAUNCHED_ROBOTS } from "@/constants/unlaunched";',
    );
  });

  test("declares the address of each language, and the same page for both", () => {
    expect(source).toContain(
      'canonical: locale === "es" ? "/es/regalos" : "/gifts"',
    );
    expect(source).toContain('en: "/gifts"');
    expect(source).toContain('es: "/es/regalos"');
  });

  test("is rendered per request: it reads the address, and nothing stale is kept", () => {
    expect(source).toContain("await searchParams");
    expect(source).not.toMatch(/export const (revalidate|dynamic)\b/);
  });
});

describe("the sitemaps and the files for assistants", () => {
  test("list the page only while the gifts are on sale", () => {
    expect(switchedRoutes({ gifts: false })).toEqual([]);
    expect(switchedRoutes({ gifts: true })).toEqual([
      {
        path: "/gifts",
        esPath: "/regalos",
        priority: 0.7,
        changeFrequency: "monthly",
      },
    ]);
    // With nothing said, it follows the switch itself.
    expect(switchedRoutes().length).toBe(GIFTS_ON_SALE ? 1 : 0);
  });

  test("the fixed list of routes does not carry it (that list does not know the switch)", () => {
    expect(staticRoutes.map((route) => route.path)).not.toContain("/gifts");
  });

  for (const name of ["sitemap-en.xml", "sitemap-es.xml"]) {
    test(`${name} appends the switched routes after the ones it always listed`, () => {
      const route = read(name, "route.ts");
      expect(route).toContain(
        "[...shownStaticRoutes(offSite), ...switchedRoutes()]",
      );
    });
  }

  test("llms.txt and llms-full.txt do not list a page that is not for sale", () => {
    for (const text of [buildLlmsTxt(), buildLlmsFullTxt()]) {
      expect(text).not.toMatch(/\/gifts|\/regalos|gift card|tarjeta regalo/i);
    }
  });
});

describe("the switch is asked on the server, and only there", () => {
  test("no client module imports the switch, the catalogue or the rules", () => {
    const offenders = GIFT_FILES.filter((path) =>
      isClient(readFileSync(path, "utf8")),
    ).filter((path) =>
      /from\s+["']@\/lib\/gifts\/(switch|catalog|rules)["']/.test(
        readFileSync(path, "utf8").replace(/import type[^;]*;/g, ""),
      ),
    );
    expect(offenders.map((path) => relative(APP, path))).toEqual([]);
  });

  test("a client module reaches the contract through the schema alone", () => {
    for (const path of GIFT_FILES.filter((p) =>
      isClient(readFileSync(p, "utf8")),
    )) {
      const imports = [
        ...readFileSync(path, "utf8")
          .replace(/import type[^;]*;/g, "")
          .matchAll(/from\s+["']@\/lib\/gifts\/(\w+)["']/g),
      ].map((m) => m[1]);
      for (const name of imports) {
        expect(`${relative(APP, path)}: ${name}`).toBe(
          `${relative(APP, path)}: schema`,
        );
      }
    }
  });

  test("only the three server modules that decide ask giftsShown()", () => {
    const askers = GIFT_FILES.filter((path) =>
      /\bgiftsShown\(\)/.test(code(readFileSync(path, "utf8"))),
    )
      .map((path) => relative(APP, path))
      .sort();
    expect(askers).toEqual([
      "(site)/[locale]/(page)/gifts/page.tsx",
      "components/gifts/gift-button-props.ts",
      "components/sections/gifts/gift-home-section.tsx",
    ]);
    for (const path of askers) {
      expect(isClient(read(path))).toBe(false);
    }
  });

  test("the home section is a server component and asks before it draws", () => {
    const source = read("components/sections/gifts/gift-home-section.tsx");
    expect(isClient(source)).toBe(false);
    expect(source).toContain("if (!giftsShown()) return null;");
  });

  for (const [service, path] of [
    ["manual-therapies", "wellness/manual-therapies"],
    ["facial-therapies", "wellness/facial-therapies"],
    ["intravenous-therapy", "medicine/intravenous-therapy"],
  ] as const) {
    test(`${path}/[slug]: the page works the button out on the server and hands the view the answer`, () => {
      const source = read("(site)/[locale]/(page)", path, "[slug]/page.tsx");
      expect(source).toContain(`serviceId: "${service}",`);
      expect(source).toContain("await giftButtonProps({");
      expect(source).toMatch(/\boffered,\s*\}\);/);
      expect(source).toContain("gift={gift}");
      // Asked once the service's own switches have been, never before.
      expect(source.indexOf("await giftButtonProps(")).toBeGreaterThan(
        source.indexOf("await publicServiceState("),
      );
      // The page itself never reads the switch.
      expect(source).not.toContain("giftsShown");
    });
  }

  test("the view only draws what it is handed", () => {
    const source = read(
      "components/sections/wellness/treatment/service-detail-view.tsx",
    );
    expect(source).toContain("gift?: GiftButtonProps;");
    expect(source).toContain("giftsShown={gift.giftsShown}");
    expect(source).not.toMatch(/lib\/gifts/);
  });
});

describe("what the buyer types", () => {
  const sources = GIFT_FILES.map((path) => [
    relative(APP, path),
    code(readFileSync(path, "utf8")),
  ]);

  test("is kept nowhere: no storage, no cookie, no database, no draft", () => {
    for (const [path, source] of sources) {
      expect(
        `${path}: ${/localStorage|sessionStorage|indexedDB|document\.cookie|cookies\(\)|writeBuyer|\.from\(/.test(source)}`,
      ).toBe(`${path}: false`);
    }
  });

  test("is logged nowhere", () => {
    for (const [path, source] of sources) {
      expect(
        `${path}: ${/\bconsole\.|\bSentry\b|captureException/.test(source)}`,
      ).toBe(`${path}: false`);
    }
  });

  test("is sent to the checkout alone: one fetch, to the route the contract names", () => {
    const fetches = sources.filter(([, source]) =>
      /\bfetch\(|\bdoFetch\(/.test(source),
    );
    expect(fetches.map(([path]) => path)).toEqual([
      "components/sections/gifts/checkout.ts",
    ]);
    expect(read("components/sections/gifts/checkout.ts")).toContain(
      '"/api/checkout/gift-session"',
    );
  });

  test("is drawn as text: no markup APIs anywhere", () => {
    for (const [path, source] of sources) {
      expect(
        `${path}: ${/dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML|document\.write/.test(source)}`,
      ).toBe(`${path}: false`);
    }
  });
});

describe("prices", () => {
  test("no price and no euro sign is typed in the gifts code: the catalogue's figure is the only one", () => {
    for (const path of GIFT_FILES) {
      // The word is fine in a comment about the rule; a figure is not.
      const typed = code(readFileSync(path, "utf8"));
      expect(
        `${relative(APP, path)}: ${/€|\bEUR\b|\d+\s?euros?\b/i.test(typed)}`,
      ).toBe(`${relative(APP, path)}: false`);
    }
  });

  test("the card the recipient gets has no price field at all", () => {
    const card = code(read("components/sections/gifts/gift-card-face.tsx"));
    expect(card).not.toMatch(/price/i);
  });
});
