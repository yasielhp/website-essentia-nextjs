import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { PromoModalLoader } from "./loader";

/**
 * How the window enters the site: the loader renders nothing on the server (so
 * the pages stay as they were, static), loads the window apart from the page,
 * and sits where the 404 and the error screens cannot reach it. Read from the
 * source where a browser would be needed.
 */

const APP = join(import.meta.dir, "..", "..");
const read = (path: string) => readFileSync(join(APP, path), "utf8");
const code = (path: string) =>
  read(path)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

describe("the loader", () => {
  test("renders nothing in a server render: not a byte of the window in any page's HTML", () => {
    expect(renderToStaticMarkup(<PromoModalLoader locale="es" />)).toBe("");
  });

  test("loads the window with next/dynamic, ssr false, and never imports it statically", () => {
    const source = code("components/promo-modal/loader.tsx");
    expect(source).toMatch(/^"use client";/);
    expect(source).toContain(
      'dynamic(() => import("./promo-modal"), { ssr: false })',
    );
    // A static import would put the window in the first JavaScript of every page.
    expect(source).not.toMatch(/import\s+[^;]*from\s+["']\.\/promo-modal["']/);
    expect(source).not.toMatch(/import\s+[^;]*from\s+["']\.\/promo-dialog["']/);
  });

  test("waits for the browser to be idle, and does not load the window on a page it never shows on", () => {
    const source = code("components/promo-modal/loader.tsx");
    expect(source).toContain("whenIdle(");
    expect(source).toContain("isPromoPath(pathname)");
    expect(source).toContain(
      "if (!idle || !isPromoPath(pathname)) return null",
    );
    // It reads the path only: `useSearchParams` would make every page dynamic.
    expect(source).toContain("usePathname");
    expect(source).not.toContain("useSearchParams");
  });

  test("nothing of the window's own code is imported by the loader but the pure rules and the idle helper", () => {
    const imports = [
      ...code("components/promo-modal/loader.tsx").matchAll(
        /^import .* from "(.*)";$/gm,
      ),
    ].map((m) => m[1]);
    expect(imports.sort()).toEqual(
      ["./decide", "./idle", "next/dynamic", "next/navigation", "react"].sort(),
    );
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
    expect(site).toContain("<ConsentManager>{children}</ConsentManager>");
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

describe("the window's container", () => {
  const source = code("components/promo-modal/promo-modal.tsx");

  test("asks the route once per language and page view, for the language it is shown in", () => {
    expect(source).toContain(
      "const replies = new Map<string, Promise<PromoReply>>()",
    );
    expect(source).toContain("/api/promo-modal?locale=${lang}");
    expect(source).toContain("replies.get(lang)");
    expect(source).toContain("let shownThisPageView = false");
  });

  test("a failed ask is not kept, and what comes back is read defensively", () => {
    expect(source).toContain("replies.delete(lang)");
    expect(source).toContain("parsePromoReply(await response.json())");
  });

  test("every decision goes through the verdict, with the real clock, tab, storage and cookie notice", () => {
    expect(source).toContain("promoVerdict({");
    expect(source).toContain("sinceLoadMs: performance.now()");
    expect(source).toContain('document.visibilityState === "visible"');
    expect(source).toContain("stored: readStoredPromo()");
    expect(source).toContain("consentAnswered: consent");
    expect(source).toContain("useConsentAnswered()");
    expect(source).toContain('addEventListener("visibilitychange"');
    expect(source).toContain('removeEventListener("visibilitychange"');
  });

  test("the button keeps the code and remembers the version as applied; closing remembers it as closed", () => {
    expect(source).toContain("writeAppliedCode(reply.code)");
    expect(source).toContain('remember("applied")');
    expect(source).toContain('remember("closed")');
    expect(source).toContain("writeStoredPromo(open.version, state)");
    // With no coupon the button only closes and goes on to booking.
    expect(source).toMatch(/reply\.code === null[\s\S]*remember\("closed"\)/);
  });

  test("the button's address comes from the router's helper (see booking-href.test.ts)", () => {
    expect(source).toContain("promoBookingHref(lang, reply.code)");
  });

  test("the consent hook is the consent manager's own", () => {
    const hook = code("components/promo-modal/use-consent-answered.ts");
    expect(hook).toContain('from "@c15t/nextjs"');
    expect(hook).toContain("useConsentManager()");
    expect(hook).toContain(
      "consentAnswered({ hasConsented: hasConsented(), activeUI })",
    );
  });

  test("nothing in the folder builds markup from the setting", () => {
    for (const file of ["promo-modal.tsx", "promo-dialog.tsx", "loader.tsx"]) {
      expect(code(`components/promo-modal/${file}`)).not.toMatch(
        /dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML/,
      );
    }
  });
});
