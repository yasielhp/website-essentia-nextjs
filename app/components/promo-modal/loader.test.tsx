import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * How the window enters the site: the loader renders nothing on the server (so
 * the markup of every page is what it was), asks the route itself and loads the
 * window apart from the page only when there is one to show, survives that
 * chunk failing to load, and sits where the 404 and the error screens cannot
 * reach it. Read from the source where a browser would be needed.
 */

const real = { c15t: { ...(await import("@c15t/nextjs")) } };

let loader: typeof import("./loader");

beforeAll(async () => {
  // The cookie notice is the consent manager's; a render outside its provider
  // would throw, so it answers as an unanswered banner.
  mock.module("@c15t/nextjs", () => ({
    ...real.c15t,
    useConsentManager: () => ({
      hasConsented: () => false,
      activeUI: "banner",
      consentInfo: null,
    }),
  }));
  loader = await import("./loader");
});

afterAll(() => {
  mock.module("@c15t/nextjs", () => real.c15t);
});

const APP = join(import.meta.dir, "..", "..");
const read = (path: string) => readFileSync(join(APP, path), "utf8");
const code = (path: string) =>
  read(path)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
const importsOf = (path: string) =>
  [...code(path).matchAll(/^import [^;]*?from "([^"]+)";/gm)].map((m) => m[1]!);

describe("the loader", () => {
  test("renders nothing in a server render: not a byte of the window in any page's HTML", () => {
    expect(renderToStaticMarkup(<loader.PromoModalLoader locale="es" />)).toBe(
      "",
    );
  });

  test("loads the window with next/dynamic, ssr false, through the import that cannot fail, and never imports it statically", () => {
    const source = code("components/promo-modal/loader.tsx");
    expect(source).toMatch(/^"use client";/);
    expect(source).toMatch(
      /dynamic\(\s*\(\) => importPromoChunk\(\(\) => import\("\.\/promo-modal"\)\),\s*\{ ssr: false \},?\s*\)/,
    );
    // A static import would put the window in the first JavaScript of every page.
    for (const chunk of [
      "promo-modal",
      "promo-dialog",
      "schedule",
      "scroll-lock",
    ]) {
      expect(source).not.toMatch(
        new RegExp(`import\\s+[^;]*from\\s+["']\\./${chunk}["']`),
      );
    }
  });

  test("the loader's own imports are the small ones: the rules, the memory, the idle wait, the boundary, the ask and the consent hook", () => {
    expect(importsOf("components/promo-modal/loader.tsx").sort()).toEqual(
      [
        "./decide",
        "./dismissals",
        "./idle",
        "./promo-boundary",
        "./reply-source",
        "./use-consent-answered",
        "@/lib/promo/response",
        "next/dynamic",
        "next/navigation",
        "react",
      ].sort(),
    );
    // And the browser-safe reader of the reply is the one it asks through.
    expect(importsOf("components/promo-modal/reply-source.ts")).toEqual([
      "@/lib/promo/response",
    ]);
  });

  test("waits for the page to load and the browser to be idle, then asks, and only on a page the window may show on", () => {
    const source = code("components/promo-modal/loader.tsx");
    expect(source).toContain("whenPageIdle(() => setReady(true))");
    expect(source).toContain("if (!ready || !allowed) return;");
    expect(source).toContain("replySource.load(lang)");
    expect(source).toContain("[ready, allowed, lang]");
    // The answer is for the language it was asked in, and the cancel is kept.
    expect(source).toContain("asked?.lang === lang");
    expect(source).toContain("return whenSettled(");
    // It reads the path only: `useSearchParams` would opt every page into dynamic rendering.
    expect(source).toContain("usePathname");
    expect(source).not.toContain("useSearchParams");
  });

  test("mounts the window only for a reply that says show, a path that may, an answered notice and a version not closed, or for the button that opens a closed one again", () => {
    const source = code("components/promo-modal/loader.tsx");
    expect(source).toContain("reply.show !== true");
    expect(source).toMatch(
      /!\(\s*promoArmed\(\{[\s\S]*?\}\)\s*\|\|\s*promoPillShows\(\{[\s\S]*?\}\)\s*\)/,
    );
    expect(source).toContain("consentAnswered: consent.answered");
    expect(source).toContain("dismissed: pageDismissals.all()");
    expect(source).toContain("stateOf: pageDismissals.stateOf");
    // And hands it the reply and the consent, so it does not ask again.
    expect(source).toContain(
      "<PromoModal locale={locale} reply={reply} consent={consent} />",
    );
    expect(source).not.toMatch(/fetch\(/);
  });

  test("whatever the window does, the page does not hear of it: a boundary around it", () => {
    const source = code("components/promo-modal/loader.tsx");
    expect(source).toMatch(
      /<PromoBoundary>\s*<PromoModal[^>]*\/>\s*<\/PromoBoundary>/,
    );
  });

  test("and around the WHOLE loader, not only the lazy dialog: a throw in its own body (the consent hook) must not reach the error screen", () => {
    const source = code("components/promo-modal/loader.tsx");
    expect(source).toMatch(
      /export function PromoModalLoader\([^)]*\)\s*\{\s*return \(\s*<PromoBoundary>\s*<PromoModalLoaderBody[^>]*\/>\s*<\/PromoBoundary>/,
    );
    expect(source).not.toMatch(/export function PromoModalLoaderBody/);
  });
});

describe("the chunk that cannot be loaded", () => {
  let errors: ReturnType<typeof spyOn>;
  beforeEach(() => {
    errors = spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => errors.mockRestore());

  test("a chunk that fails to load (a 404 after a deploy, a dropped network) is a window that draws nothing, never a throw", async () => {
    const stand = await loader.importPromoChunk<{ default: unknown }>(() =>
      Promise.reject(new Error("ChunkLoadError: Loading chunk 123 failed")),
    );
    expect(typeof stand.default).toBe("function");
    expect((stand.default as () => null)()).toBeNull();
    expect(errors).toHaveBeenCalledTimes(1);
    expect(String(errors.mock.calls[0]![0])).toContain("[promo]");
  });

  test("a chunk that loads is handed through as it is", async () => {
    const chunk = { default: () => "the window" };
    expect(await loader.importPromoChunk(() => Promise.resolve(chunk))).toBe(
      chunk,
    );
    expect(errors).not.toHaveBeenCalled();
  });

  test("the real import goes through it, so there is no way to the chunk that does not", () => {
    const source = code("components/promo-modal/loader.tsx");
    expect(source.match(/import\("\.\/promo-modal"\)/g)).toHaveLength(1);
    expect(source).toContain("importPromoChunk(() => import(");
  });
});

describe("where it is mounted", () => {
  const PAGE_LAYOUT = "(site)/[locale]/(page)/layout.tsx";
  const SITE_LAYOUT = "(site)/[locale]/layout.tsx";

  test("in the page layout, inside the translations, after the footer, with the language", () => {
    const source = code(PAGE_LAYOUT);
    expect(source).toContain(
      'import { PromoModalLoader } from "@components/promo-modal/loader"',
    );
    expect(source).toContain("<PromoModalLoader locale={locale} />");
    const open = source.indexOf("<NextIntlClientProvider");
    const footer = source.indexOf("<Footer />");
    const mounted = source.indexOf("<PromoModalLoader");
    const close = source.indexOf("</NextIntlClientProvider>");
    expect(open).toBeGreaterThan(-1);
    expect(footer).toBeGreaterThan(open);
    expect(mounted).toBeGreaterThan(footer);
    expect(close).toBeGreaterThan(mounted);
  });

  test("the page layout is inside the consent manager, which the window reads", () => {
    const site = code(SITE_LAYOUT);
    expect(site).toContain(
      "<ConsentManager locale={locale}>{children}</ConsentManager>",
    );
    // The window is not mounted by the root layout, which has neither the
    // translations nor a way to leave out the 404 and the error screens.
    expect(site).not.toContain("PromoModal");
  });

  test("the 404 and the error screens are outside the page layout, so they never carry it", () => {
    for (const screen of [
      "(site)/[locale]/not-found.tsx",
      "(site)/[locale]/error.tsx",
      "global-not-found.tsx",
      "error.tsx",
    ]) {
      expect(existsSync(join(APP, screen))).toBe(true);
      expect(code(screen)).not.toContain("PromoModal");
    }
    // They sit beside the page layout's folder, not under it.
    expect(existsSync(join(APP, "(site)/[locale]/(page)/not-found.tsx"))).toBe(
      false,
    );
    expect(existsSync(join(APP, "(site)/[locale]/(page)/error.tsx"))).toBe(
      false,
    );
  });

  test("the account and the dashboard are other route groups: no site layout at all", () => {
    expect(existsSync(join(APP, "(account)/layout.tsx"))).toBe(true);
    expect(code("(account)/layout.tsx")).not.toContain("PromoModal");
    expect(code("(dashboard)/layout.tsx")).not.toContain("PromoModal");
  });
});

describe("the cookie notice, and what 'answered' leans on", () => {
  test('the provider forces `country: "ES"`, so every visitor gets the opt-in banner and `hasConsented()` becomes true when she chooses', () => {
    // If this ever changes to a jurisdiction with no banner, nobody would
    // "choose", `hasConsented()` would stay false and the window would never
    // show. See the comment in use-consent-answered.ts.
    const provider = code("components/consent-manager/provider.tsx");
    expect(provider).toContain('overrides: { country: "ES" }');
    expect(provider).toContain("policyPackPresets.europeOptIn()");
    expect(read("components/promo-modal/use-consent-answered.ts")).toContain(
      'overrides: { country: "ES" }',
    );
  });

  test("the hooks are the consent manager's own", () => {
    const hook = code("components/promo-modal/use-consent-answered.ts");
    expect(hook).toContain('from "@c15t/nextjs"');
    expect(hook).toContain("useConsentManager()");
    expect(hook).toContain(
      "consentAnswered({ hasConsented: hasConsented(), activeUI })",
    );
    expect(hook).toContain("consentTime: consentInfo?.time");
  });
});

describe("the window's container", () => {
  const source = code("components/promo-modal/promo-modal.tsx");

  test("the privacy link of the consent box is built in the visitor's language, as the booking button's address is", () => {
    expect(source).toContain(
      'privacyHref: getPathname({ locale: lang, href: "/privacy" })',
    );
  });

  test("a window that asks for an address: the door takes it, the window is remembered as USED (never merely closed), and the code is never kept by the browser, which never had it", () => {
    expect(source).toContain("subscribeFromWelcomeWindow({");
    // Its only memory of a subscription is `applied`, set when the door says ok.
    expect(source).toMatch(
      /onSubscribed: \(\) => \{[^}]*pageDismissals\.add\(reply\.version, "applied"\);\s*setCaptured\(true\);/,
    );
    // Closing the thanks is using the window; closing it unused is closing it.
    expect(source).toContain('remember(captured ? "applied" : "closed")');
    // The pill never comes back for an address that was given.
    expect(source).toMatch(/const pill =\s*!captured &&/);
    // The only place a code reaches storage is the button window's own button.
    expect(source.match(/writeAppliedCode\(/g)).toHaveLength(1);
    expect(source).toMatch(
      /onApply=\{\(\) => \{[\s\S]*?writeAppliedCode\(reply\.code\)/,
    );
    // What it sends is the address, her yes and the language: no code, no id.
    expect(source).toMatch(
      /subscribeFromWelcomeWindow\(\{\s*email,\s*consent,\s*locale: lang,\s*\}\)/,
    );
  });

  test("takes the reply and the consent as props and never asks the route itself", () => {
    expect(source).toContain("reply: Extract<PromoReply, { show: true }>;");
    expect(source).toContain("consent: ConsentGate;");
    expect(source).not.toMatch(/fetch\(|replySource|parsePromoReply/);
  });

  test("every decision of when goes through the scheduler, with the browser's own clock, tab and memory", () => {
    expect(source).toContain("startPromoScheduler(");
    expect(source).toContain("browserScheduleEnv()");
    const scheduler = code("components/promo-modal/schedule.ts");
    expect(scheduler).toContain("promoVerdict({");
    expect(scheduler).toContain("performance.now()");
    expect(scheduler).toContain("dismissals: pageDismissals");
    expect(scheduler).toContain("pageView,");
  });

  test("the effect looks again when the notice is answered (`answered` and `answeredAtMs` in its dependencies), and not while the window is open", () => {
    expect(source).toContain("const { answered, answeredAtMs } = consent;");
    expect(source).toContain("[reply, answered, answeredAtMs, pathname, open]");
    expect(source).toContain("if (open) return;");
    expect(source).toContain("return scheduler.stop;");
  });

  test("the button keeps the code and remembers the version as applied; closing remembers it as closed", () => {
    expect(source).toContain("writeAppliedCode(reply.code)");
    expect(source).toContain('remember("applied")');
    expect(source).toContain('remember("closed")');
    expect(source).toContain("pageDismissals.add(reply.version, state)");
    // With no coupon the button only closes and goes on to booking.
    expect(source).toMatch(/reply\.code === null[\s\S]*remember\("closed"\)/);
  });

  test("the button's address is decided by promoTarget: the booking page by default (the router's helper, see booking-href.test.ts) or the address typed for her language (see target.test.ts)", () => {
    expect(source).toMatch(
      /promoTarget\(\{\s*href: reply\.href,\s*code: reply\.code,\s*locale: lang,?\s*\}\)/,
    );
    expect(source).toContain("target={target}");
    // A window whose address is not one is not drawn.
    expect(source).toMatch(/if \(!isCapture && target === null\) return null;/);
    expect(source).not.toContain("promoBookingHref");
    expect(code("components/promo-modal/target.ts")).toContain(
      "promoBookingHref(locale, code)",
    );
  });

  test("the coupon is kept WHEREVER the button leads: what the button does does not look at the target", () => {
    const apply = source.slice(
      source.indexOf("onApply={() => {"),
      source.indexOf("}}", source.indexOf("onApply={() => {")),
    );
    expect(apply).toContain("writeAppliedCode(reply.code)");
    expect(apply).toContain('remember("applied")');
    expect(apply).toContain('remember("closed")');
    expect(apply).not.toMatch(/target|href/);
  });

  test("the button that opens it again: drawn when promoPillShows says, from this visit's memory; it opens the same window, and its ✕ remembers the version as hidden", () => {
    expect(source).toMatch(
      /promoPillShows\(\{\s*pathname,\s*reply,\s*consentAnswered: answered,\s*stateOf: pageDismissals\.stateOf,?\s*\}\)/,
    );
    expect(source).toContain("if (!open && !pill) return null;");
    expect(source).toContain("onOpen={() => setOpen(true)}");
    expect(source).toContain('pageDismissals.add(reply.version, "hidden");');
    // Its words: the welcome when there is a discount («−10 % de
    // bienvenida»), else «Ver la oferta», and what a screen reader hears
    // before a discount.
    expect(source).toContain('label={welcomeText ?? t("reopen.offer")}');
    expect(source).toContain(
      'context={welcomeText === null ? null : t("reopen.context")}',
    );
    // While the window is open it is hidden, but stays in the page, so the
    // focus goes back to it.
    expect(source).toContain("concealed={open}");
    expect(source).toMatch(/\{pill && \([\s\S]*<PromoPill[\s\S]*\{open && \(/);
  });

  test("nothing in the folder builds markup from the setting", () => {
    for (const file of [
      "promo-modal.tsx",
      "promo-dialog.tsx",
      "promo-pill.tsx",
      "loader.tsx",
      "promo-boundary.tsx",
    ]) {
      expect(code(`components/promo-modal/${file}`)).not.toMatch(
        /dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML/,
      );
    }
  });
});

describe("what the comments claim", () => {
  test("no file of the window says it keeps pages static: it does not decide that, and they are not", () => {
    for (const file of [
      "loader.tsx",
      "promo-modal.tsx",
      "promo-dialog.tsx",
      "idle.ts",
      "decide.ts",
      "schedule.ts",
    ]) {
      const comments = read(`components/promo-modal/${file}`);
      expect(comments).not.toMatch(
        /pages stay static|stay static|stays static/,
      );
    }
    for (const file of [
      "app/api/promo-modal/route.ts",
      "app/lib/promo/public.ts",
      "app/lib/promo/public-load.ts",
      "app/lib/promo/response.ts",
    ]) {
      expect(readFileSync(join(APP, "..", file), "utf8")).not.toMatch(
        /pages stay static|stay static/,
      );
    }
  });
});
