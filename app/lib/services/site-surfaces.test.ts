import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import {
  facialTreatments,
  ivProtocols,
  manualTherapyTreatments,
} from "@/data/services-data";
import { buildLlmsFullTxt, buildLlmsTxt, llmsFamilies } from "@/lib/llms";
import {
  getTreatmentPaths,
  shownStaticRoutes,
  staticRoutes,
} from "@/lib/sitemap-data";
import {
  ALL_SERVICES_ON,
  SERVICE_IDS,
  SERVICE_ROUTES,
  hiddenServiceIds,
  offeredServiceIds,
  type ServiceId,
  type ServiceStates,
} from "@/lib/services/state";
import { serviceCatalogue } from "@/lib/treatments/catalogue";
import { NOTHING_HIDDEN } from "@/lib/treatments/visibility";

/**
 * Every public surface that follows a service's two switches, held to them.
 *
 * The pages are read from their SOURCE, as `cards.test.ts` reads them for a
 * hidden treatment: each asks the state on the server and answers 404 while
 * the service is off the site. The sitemaps, the files for assistants and the
 * visitors' catalogue are pure builders, run here with a service hidden and
 * with one that is on the site and not bookable. What the components draw is
 * `app/components/service-states.test.tsx`; what the booking form's writes
 * refuse is `public-booking.test.ts`.
 */

const APP = join(import.meta.dir, "../..");
const SITE = join(APP, "(site)/[locale]/(page)");
const read = (...path: string[]) => readFileSync(join(...path), "utf8");

const PAGES: [ServiceId, string][] = [
  ["manual-therapies", "wellness/manual-therapies"],
  ["facial-therapies", "wellness/facial-therapies"],
  ["intravenous-therapy", "medicine/intravenous-therapy"],
];

const ON = { active: true, visible: true };
const NOT_BOOKABLE = { active: false, visible: true };
const HIDDEN = { active: true, visible: false };
const states = (over: Partial<ServiceStates>): ServiceStates => ({
  ...ALL_SERVICES_ON,
  ...over,
});

describe("the three services' pages are where the routes say", () => {
  test("each list page lives at its service's address", () => {
    for (const [service, path] of PAGES) {
      expect(SERVICE_ROUTES[service]).toBe(`/${path}`);
    }
    expect(PAGES.map(([service]) => service)).toEqual([...SERVICE_IDS]);
  });
});

describe("a service switched off the site has no page", () => {
  for (const [service, path] of PAGES) {
    test(`${path}: the list asks the state on the server and answers 404 while it is off`, () => {
      const source = read(SITE, path, "page.tsx");
      expect(source).toContain(
        `const { shown, offered } = await publicServiceState("${service}");`,
      );
      expect(source).toMatch(/if \(!shown\) notFound\(\);/);
      expect(source).toContain('import { notFound } from "next/navigation";');
      // Before anything of the page is read or drawn.
      expect(source.indexOf("if (!shown) notFound();")).toBeLessThan(
        source.indexOf("await listHiddenTreatments("),
      );
      // A 404, not a redirect.
      expect(source).not.toMatch(/\bredirect\(/);
      // Rebuilt as often as the state is kept.
      expect(source).toContain("export const revalidate = 300;");
    });

    test(`${path}: the 404 has no title or description of the service`, () => {
      const source = read(SITE, path, "page.tsx");
      const metadata = source.slice(
        source.indexOf("export async function generateMetadata"),
        source.indexOf("export default async function"),
      );
      expect(metadata).toContain(
        `if (!(await isServiceShown("${service}"))) return {};`,
      );
      expect(metadata.indexOf("isServiceShown(")).toBeLessThan(
        metadata.indexOf("getTranslations("),
      );
    });

    test(`${path}: on the site but not bookable, the list is told so`, () => {
      const source = read(SITE, path, "page.tsx");
      expect(source).toMatch(/<TreatmentSection[^>]*bookable=\{offered\}/);
    });

    test(`${path}/[slug]: every treatment of it answers 404 too, and none keeps its metadata`, () => {
      const source = read(SITE, path, "[slug]/page.tsx");
      expect(source).toContain(
        `const { shown, offered } = await publicServiceState("${service}");`,
      );
      expect(source).toMatch(/if \(!shown\) notFound\(\);/);
      expect(source).toContain(
        `if (!(await isServiceShown("${service}"))) return {};`,
      );
      expect(source).not.toMatch(/\bredirect\(/);
      expect(source).toContain("export const revalidate = 300;");
      // The treatment's own rule is still there, untouched.
      expect(source).toContain(`await isTreatmentHidden("${service}", slug)`);
    });

    test(`${path}/[slug]: not bookable online, the page hands the view no booking address`, () => {
      const source = read(SITE, path, "[slug]/page.tsx");
      expect(source).toMatch(
        new RegExp(
          `bookingHref=\\{\\s*offered\\s*\\? \`/booking\\?service=${service}&treatment=\\$\\{\\w+\\.id\\}\`\\s*: null\\s*\\}`,
        ),
      );
      // The address is written nowhere else on the page.
      expect(source.split("/booking?service=").length - 1).toBe(1);
    });
  }

  test("the voucher checkout answers 404 while the service cannot be booked from the website", () => {
    const source = read(
      SITE,
      "wellness/manual-therapies/[slug]/bonus/checkout/[planId]/page.tsx",
    );
    expect(source).toContain(
      'if (!(await isServiceOffered("manual-therapies"))) notFound();',
    );
    // Before the plans are read and the form drawn.
    expect(source.indexOf("isServiceOffered(")).toBeLessThan(
      source.indexOf("<BonusCheckoutPage"),
    );
    expect(source).not.toMatch(/\bredirect\(/);
  });

  test("and the payment of a voucher asks the database itself before it makes an order", () => {
    const source = read(APP, "api/checkout/bonus-session/route.ts");
    const asked = source.indexOf(
      "const service = await readServiceState(db, route.family);",
    );
    expect(asked).toBeGreaterThan(-1);
    expect(source).toMatch(
      /if \(!service \|\| service === "failed" \|\| !isOffered\(service\)\) \{\s*return NextResponse\.json\(\{ error: "Bonus not available" \}, \{ status: 404 \}\);/,
    );
    // Nothing is written, and no payment is built, before that answer.
    expect(asked).toBeLessThan(source.indexOf('.from("bonus_orders")'));
    expect(asked).toBeLessThan(source.indexOf("provider.buildFormData("));
  });
});

describe("the site's layout reads the states once and hands them down", () => {
  const layout = read(APP, "(site)/[locale]/layout.tsx");

  test("on the server, through the cached read, and into the provider the menus, the hubs and the booking form read", () => {
    expect(layout).toContain("const states = await listServiceStates();");
    expect(layout).toMatch(
      /<ServiceStatesProvider\s+states=\{states\}\s+giftsShown=\{giftsAreShown\}\s+methodShown=\{!methodHidden\}\s*>/,
    );
    expect(layout).not.toMatch(/^\s*["']use client["']/m);
    // Everything that draws a service is inside it.
    const provided = layout.slice(
      layout.indexOf("<ServiceStatesProvider"),
      layout.indexOf("</ServiceStatesProvider>"),
    );
    expect(provided).toContain("{children}");
    expect(provided).toContain("<WebMcpTools");
  });

  test("the schema.org of every page lists the services that are on the site, and only those", () => {
    expect(layout).toContain("buildSchemaOrg(locale, shownServiceIds(states))");
    const graph = layout.slice(
      layout.indexOf("function buildSchemaOrg"),
      layout.indexOf("export default"),
    );
    expect(graph).toContain(".filter(([id]) => shown.includes(id))");
    // Each name stands beside the service it is, in both languages.
    for (const [id, names] of [
      ["manual-therapies", ["Terapias Manuales", "Manual Therapies"]],
      ["facial-therapies", ["Faciales Terapéuticos", "Therapeutic Facials"]],
      ["intravenous-therapy", ["Terapia IV", "IV Therapy"]],
    ] as const) {
      for (const name of names) {
        expect(graph).toMatch(
          new RegExp(
            `"${id}",\\s*\\{ "@type": "MedicalTherapy", name: "${name}" \\}`,
          ),
        );
      }
    }
  });

  test("the account area draws the same header and footer, so its layout hands them the states too", () => {
    const account = read(APP, "(account)/layout.tsx");
    expect(account).toContain(
      "const serviceStates = await listServiceStates();",
    );
    const provided = account.slice(
      account.indexOf("<ServiceStatesProvider"),
      account.indexOf("</ServiceStatesProvider>"),
    );
    expect(provided).toContain("states={serviceStates}");
    expect(provided).toContain("<Header />");
    expect(provided).toContain("<Footer />");
  });

  test("every layout that draws the public menus is one of those two: nothing draws them without the states", () => {
    const menus = /from\s+["']@\/?components\/(header|footer)["']/;
    const under = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) return under(path);
        return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
          ? [path]
          : [];
      });
    const users = under(APP)
      .filter((path) => menus.test(readFileSync(path, "utf8")))
      .map((path) => relative(APP, path))
      .sort();
    expect(users).toEqual([
      "(account)/layout.tsx",
      "(site)/[locale]/(page)/layout.tsx",
    ]);
    // The second sits inside the site's root layout, which provides them.
    expect(layout).toMatch(/<ServiceStatesProvider\s+states=\{states\}/);
  });

  test("both layouts ask whether the gifts are shown ON THE SERVER and hand the boolean to the menus: the switch reads an environment variable the browser does not have", () => {
    for (const file of ["(site)/[locale]/layout.tsx", "(account)/layout.tsx"]) {
      const source = read(APP, file);
      expect(source).toContain(
        'import { giftsShown } from "@/lib/gifts/switch";',
      );
      expect(source).toContain("const giftsAreShown = giftsShown();");
      expect(source).toContain("giftsShown={giftsAreShown}");
      expect(source).not.toMatch(/^\s*["']use client["']/m);
    }
  });

  test("both layouts ask ON THE SERVER whether the method's treatment is hidden and hand the answer to the menus: its page answers 404 while it is", () => {
    for (const file of ["(site)/[locale]/layout.tsx", "(account)/layout.tsx"]) {
      const source = read(APP, file);
      expect(source).toContain("const methodHidden = await isTreatmentHidden(");
      expect(source).toContain("methodShown={!methodHidden}");
    }
  });

  test("the context's own module reads nothing: it is handed the states", () => {
    const context = read(APP, "components/service-states.tsx");
    expect(context).toMatch(/^"use client";/);
    expect(context).not.toMatch(
      /public-state|insforge|@\/actions\/|\.from\(|fetch\(|lib\/gifts|process\.env/,
    );
    expect(context).toContain("createContext<ServiceStates>(ALL_SERVICES_ON)");
  });
});

describe("the sitemaps", () => {
  const list = (routes: readonly { path: string }[]) =>
    routes.map((route) => route.path);

  test("with every service on (or no answer) nothing changes", () => {
    expect(shownStaticRoutes()).toEqual(staticRoutes);
    expect(shownStaticRoutes(hiddenServiceIds(ALL_SERVICES_ON))).toEqual(
      staticRoutes,
    );
    expect(getTreatmentPaths(NOTHING_HIDDEN, [])).toEqual(getTreatmentPaths());
    for (const route of Object.values(SERVICE_ROUTES)) {
      expect(list(staticRoutes)).toContain(route);
    }
  });

  test("a service off the site leaves: its list page and every treatment of it, in both languages", () => {
    const off = hiddenServiceIds(states({ "manual-therapies": HIDDEN }));
    expect(off).toEqual(["manual-therapies"]);
    expect(list(shownStaticRoutes(off))).toEqual(
      list(staticRoutes).filter((p) => p !== "/wellness/manual-therapies"),
    );
    const treatments = getTreatmentPaths(NOTHING_HIDDEN, off);
    expect(
      treatments.filter(
        ({ path, esPath }) =>
          path.includes("manual-therapies") ||
          esPath.includes("terapias-manuales"),
      ),
    ).toEqual([]);
    expect(treatments).toHaveLength(
      facialTreatments.length + ivProtocols.length,
    );
  });

  test("a service that is on the site and only cannot be booked STAYS: its pages exist", () => {
    const off = hiddenServiceIds(states({ "manual-therapies": NOT_BOOKABLE }));
    expect(off).toEqual([]);
    expect(list(shownStaticRoutes(off))).toContain(
      "/wellness/manual-therapies",
    );
    expect(getTreatmentPaths(NOTHING_HIDDEN, off)).toHaveLength(
      manualTherapyTreatments.length +
        facialTreatments.length +
        ivProtocols.length,
    );
  });

  test("a treatment hidden for its own session type is still left out, with or without its service", () => {
    const hidden = { ...NOTHING_HIDDEN, "facial-therapies": ["aurum"] };
    const paths = getTreatmentPaths(hidden, ["intravenous-therapy"]).map(
      ({ path }) => path,
    );
    expect(paths).not.toContain("/wellness/facial-therapies/aurum");
    expect(paths).toContain("/wellness/facial-therapies/anesis");
    expect(paths.filter((p) => p.includes("intravenous"))).toEqual([]);
  });

  test("all three off the site leaves the rest of the site, and the booking page", () => {
    const off = hiddenServiceIds(
      states({
        "manual-therapies": HIDDEN,
        "facial-therapies": HIDDEN,
        "intravenous-therapy": HIDDEN,
      }),
    );
    expect(getTreatmentPaths(NOTHING_HIDDEN, off)).toEqual([]);
    const left = list(shownStaticRoutes(off));
    expect(left).toContain("/wellness");
    expect(left).toContain("/medicine");
    expect(left).toContain("/booking");
    expect(left).toHaveLength(staticRoutes.length - 3);
  });

  for (const name of ["sitemap-en.xml", "sitemap-es.xml"]) {
    test(`${name} reads the states and hands both builders the services that are off the site`, () => {
      const route = read(APP, name, "route.ts");
      expect(route).toContain("listServiceStates(),");
      expect(route).toContain("const offSite = hiddenServiceIds(states);");
      expect(route).toContain("shownStaticRoutes(offSite)");
      expect(route).toContain("getTreatmentPaths(hidden, offSite)");
      // The unfiltered list is not what it walks any more.
      expect(route).not.toMatch(/\bstaticRoutes\b/);
    });
  }
});

describe("/llms.txt and /llms-full.txt list only what can be booked today", () => {
  const BUILDERS = {
    "llms.txt": buildLlmsTxt,
    "llms-full.txt": buildLlmsFullTxt,
  };
  const ALL = offeredServiceIds(ALL_SERVICES_ON);

  test("with every service on offer the files are the ones they were", () => {
    expect(ALL).toEqual([...SERVICE_IDS]);
    for (const build of Object.values(BUILDERS)) {
      expect(build(NOTHING_HIDDEN, ALL)).toBe(build());
    }
    expect(buildLlmsTxt()).toContain(
      "Today it offers manual therapies, therapeutic facials and IV therapy, booked online and given at the centre.",
    );
  });

  for (const [name, state] of [
    ["off the site", HIDDEN],
    ["on the site but not bookable", NOT_BOOKABLE],
  ] as const) {
    test(`a service ${name} is left out whole, in both files: its page, its treatments, its name in the summary`, () => {
      const offered = offeredServiceIds(states({ "manual-therapies": state }));
      expect(offered).toEqual(["facial-therapies", "intravenous-therapy"]);
      expect(llmsFamilies(NOTHING_HIDDEN, offered).map((f) => f.id)).toEqual(
        offered,
      );
      for (const [file, build] of Object.entries(BUILDERS)) {
        const text = build(NOTHING_HIDDEN, offered);
        expect(`${file}: ${text.includes("/wellness/manual-therapies")}`).toBe(
          `${file}: false`,
        );
        expect(text).not.toMatch(/manual therap/i);
        for (const treatment of manualTherapyTreatments) {
          expect(text).not.toContain(`/${treatment.id})`);
        }
        expect(text).toContain(
          "Today it offers therapeutic facials and IV therapy, booked online and given at the centre.",
        );
        // The others are all there.
        expect(text).toContain(".com/wellness/facial-therapies/aurum");
        expect(text).toContain(".com/medicine/intravenous-therapy/");
        expect(text).toContain(".com/booking");
      }
    });
  }

  test("one service on offer is named alone", () => {
    expect(buildLlmsTxt(NOTHING_HIDDEN, ["intravenous-therapy"])).toContain(
      "Today it offers IV therapy, booked online and given at the centre.",
    );
  });

  test("with none on offer the files say that online booking is not available, and send nobody to the booking page", () => {
    for (const [file, build] of Object.entries(BUILDERS)) {
      const text = build(NOTHING_HIDDEN, []);
      expect(text).toContain("Online booking is not available right now.");
      expect(text).not.toContain("Today it offers");
      expect(`${file}: ${text.includes(".com/booking")}`).toBe(
        `${file}: false`,
      );
      for (const route of Object.values(SERVICE_ROUTES)) {
        expect(text).not.toContain(`.com${route}`);
      }
      // Who the centre is, and how to reach it, is still there.
      expect(text).toContain("Rambla de Santa Cruz, 83");
      expect(text).toContain(".com/contact");
    }
  });

  for (const name of ["llms.txt", "llms-full.txt"]) {
    test(`/${name} reads the states and hands the builder the services on offer`, () => {
      const route = read(APP, name, "route.ts");
      expect(route).toContain(
        "const offered = offeredServiceIds(await listServiceStates());",
      );
      expect(route).toMatch(/buildLlms(Full)?Txt\(hidden, offered\)/);
      expect(route).toContain("export const revalidate = 300;");
    });
  }
});

describe("the visitors' agent tools (WebMCP)", () => {
  const ids = (offered?: readonly string[]) =>
    serviceCatalogue([], "en", [], offered).map((entry) => entry.id);

  test("the centre's own assistants are handed no list: every service, as before", () => {
    expect(ids()).toEqual(ids([...SERVICE_IDS]));
    expect(ids().slice(0, 3)).toEqual([...SERVICE_IDS]);
    expect(ids()).toContain(
      `manual-therapies:${manualTherapyTreatments[0]!.id}`,
    );
  });

  test("a service that is not on offer is left out, with its treatments", () => {
    const listed = ids(["facial-therapies", "intravenous-therapy"]);
    expect(listed).toEqual(["facial-therapies", "intravenous-therapy"]);
    expect(listed.some((id) => id.startsWith("manual-therapies"))).toBe(false);
  });

  test("with another one off, the manual therapies are listed one by one as ever", () => {
    const listed = ids(["manual-therapies", "facial-therapies"]);
    expect(listed).not.toContain("intravenous-therapy");
    expect(
      listed.filter((id) => id.startsWith("manual-therapies:")),
    ).toHaveLength(manualTherapyTreatments.length);
  });

  test("none on offer is an empty list, not everything", () => {
    expect(ids([])).toEqual([]);
  });

  test("both tools ask the server for the states when they are used, and a failed read blocks nothing", () => {
    const tools = read(APP, "components/webmcp-tools.tsx");
    expect(tools.split("fetchServiceStates().catch(").length - 1).toBe(2);
    expect(tools.split("() => ALL_SERVICES_ON").length - 1).toBe(2);
    // The list: only the services on offer.
    expect(tools).toMatch(
      /serviceCatalogue\(\s*prices,\s*locale === "es" \? "es" : "en",\s*hidden,\s*offeredServiceIds\(states\),\s*\)/,
    );
    // Availability: off the site is an unknown service; not bookable is said
    // as such, and its calendar is not asked.
    expect(tools).toContain("if (!service || (state && !isShown(state))) {");
    expect(tools).toContain("if (state && !isOffered(state)) {");
    expect(tools.indexOf("if (state && !isOffered(state)) {")).toBeLessThan(
      tools.indexOf("/api/google/calendar/freebusy"),
    );
  });

  test("the action they ask is public, read-only and takes nothing", () => {
    const action = read(APP, "actions/service-states-public.ts");
    expect(action).toMatch(/^"use server";/);
    expect(action).toContain(
      "export async function fetchServiceStates(): Promise<ServiceStates> {",
    );
    expect(action).toContain("return listServiceStates();");
    // A `"use server"` module exports async functions and nothing else.
    expect(
      [...action.matchAll(/^export\s+(\S+)\s+(\S+)/gm)].map(
        (m) => `${m[1]} ${m[2]}`,
      ),
    ).toEqual(["async function"]);
  });

  test("the staff's own list of services is not handed the switches: the team is not blocked", () => {
    const staff = read(APP, "api/[transport]/tools/services.ts");
    expect(staff).toContain('serviceCatalogue(prices, "en", hidden)');
    expect(staff).not.toMatch(/service-states|services\/state|public-state/);
  });
});

describe("the team is not blocked by either switch", () => {
  test("the dashboard's «Nueva reserva» and the edit screen list the three services whatever their switches say", () => {
    const picker = read(APP, "services/bookable-services.client.ts");
    const query = picker.slice(
      picker.indexOf('.from("service_settings")'),
      picker.indexOf("const rows"),
    );
    expect(query).toContain('.select("id, title")');
    expect(query).not.toMatch(/\.eq\(\s*"(active|visible)"/);
    // Still only the services the site books.
    expect(picker).toContain("bookableServices.find((b) => b.id === row.id)");
  });

  test("the desk's booking and the assistants' never read the switches", () => {
    for (const file of [
      "lib/bookings/desk-create.ts",
      "lib/bookings/for-staff.ts",
    ]) {
      const source = read(APP, file);
      expect(source).not.toMatch(
        /readServiceState|isOffered|isServiceOffered|public-state|\bvisible\b/,
      );
      expect(source).not.toMatch(
        /from\("service_settings"\)[\s\S]{0,120}\.eq\(\s*"active"/,
      );
    }
  });

  test("ON, for reference, is both switches on", () => {
    expect(ALL_SERVICES_ON["manual-therapies"]).toEqual(ON);
  });
});
