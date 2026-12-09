import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import createMiddleware from "next-intl/middleware";
import { NextRequest } from "next/server";
import { routing } from "../../../../../i18n/routing";
import { config as proxyConfig } from "../../../../../proxy";
import robots from "@/robots";
import { thirdPartyScriptsAllowed } from "@/components/consent-manager/third-party-scripts";
import { isPromoPath } from "@/components/promo-modal/decide";
import { staticRoutes } from "@/lib/sitemap-data";
import { payTokenFor, payUrl } from "@/lib/bookings/pay-token";

/**
 * Where the payment page lives and everything around its address that must
 * agree: the routing table, the proxy that has to run for it, robots, the
 * welcome window, the third-party scripts and the sitemaps. Read from the
 * real modules (not copies of their lists), so a change there that would
 * leave the page unreachable, indexed or interrupted fails here.
 */

const ID = "11111111-1111-4111-8111-111111111111";
const saved = process.env.BOOKING_CLAIM_SECRET;
let token = "";

beforeAll(() => {
  process.env.BOOKING_CLAIM_SECRET = "test-pay-route-secret";
  token = payTokenFor(ID, new Date(Date.now() + 3_600_000));
});
afterAll(() => {
  if (saved === undefined) delete process.env.BOOKING_CLAIM_SECRET;
  else process.env.BOOKING_CLAIM_SECRET = saved;
});

const urls = () => ({
  en: new URL(payUrl("https://app.example.test", "en", token)).pathname,
  es: new URL(payUrl("https://app.example.test", "es", token)).pathname,
});

describe("the address", () => {
  test("the routing table has it in both languages, where the link builder puts it", () => {
    expect(routing.pathnames["/booking/pay/[token]"]).toEqual({
      en: "/booking/pay/[token]",
      es: "/reserva/pagar/[token]",
    });
    const { en, es } = urls();
    expect(en).toBe(`/booking/pay/${encodeURIComponent(token)}`);
    expect(es).toBe(`/es/reserva/pagar/${encodeURIComponent(token)}`);
  });

  test("the proxy runs for the link: a path with a dot is skipped by its matcher, and the token must not have one", () => {
    // Next compiles the matcher with path-to-regexp; its one group is a plain
    // regular expression over the whole path.
    const [pattern] = proxyConfig.matcher;
    const reaches = (path: string) => new RegExp(`^${pattern}$`).test(path);
    // The matcher still does what this test relies on.
    expect(reaches("/booking")).toBe(true);
    expect(reaches("/logo.svg")).toBe(false);
    const { en, es } = urls();
    expect(token).not.toContain(".");
    expect(reaches(en)).toBe(true);
    expect(reaches(es)).toBe(true);
  });
});

describe("the locale middleware", () => {
  test("rewrites both addresses to the page under `[locale]`, with no redirect", () => {
    const middleware = createMiddleware(routing);
    // Several tokens, so every character the token alphabet has is exercised.
    const tokens = [
      token,
      ...[1, 2, 3].map((n) =>
        payTokenFor(
          ID.replace("1111", `${n}${n}${n}${n}`),
          new Date(Date.now() + n * 3_600_000),
        ),
      ),
    ];
    for (const each of tokens) {
      for (const locale of ["en", "es"] as const) {
        const response = middleware(
          new NextRequest(payUrl("https://app.example.test", locale, each)),
        );
        expect(response.status).toBe(200);
        expect(response.headers.get("location")).toBeNull();
        expect(response.headers.get("x-middleware-rewrite")).toBe(
          `https://app.example.test/${locale}/booking/pay/${each}`,
        );
      }
    }
  });
});

describe("kept out of sight", () => {
  test("robots disallows it in both languages", () => {
    const rules = robots().rules;
    const first = Array.isArray(rules) ? rules[0]! : rules;
    const disallow = ([] as string[]).concat(first.disallow ?? []);
    expect(disallow).toContain("/booking/pay/");
    expect(disallow).toContain("/es/reserva/pagar/");
    const { en, es } = urls();
    for (const path of [en, es]) {
      expect(disallow.some((rule) => path.startsWith(rule))).toBe(true);
    }
  });

  test("it is not in either sitemap", () => {
    const listed = staticRoutes.flatMap((route) => [route.path, route.esPath]);
    expect(listed.filter((path) => /pay|pagar/.test(path))).toEqual([]);
  });

  test("the welcome window never opens on it", () => {
    const { en, es } = urls();
    expect(isPromoPath(en)).toBe(false);
    expect(isPromoPath(es)).toBe(false);
  });

  test("no third-party script loads on it: its address carries a live token", () => {
    const { en, es } = urls();
    expect(thirdPartyScriptsAllowed(en)).toBe(false);
    expect(thirdPartyScriptsAllowed(es)).toBe(false);
  });
});

describe("the page", () => {
  const source = readFileSync(
    join(
      import.meta.dir,
      "../../../../(site)/[locale]/(page)/booking/pay/[token]/page.tsx",
    ),
    "utf8",
  );

  test("is rendered on every request and never kept", () => {
    expect(source).toMatch(/export const dynamic = "force-dynamic"/);
  });

  test("is not for a search engine", () => {
    expect(source).toMatch(/robots:\s*\{\s*index:\s*false,\s*follow:\s*false/);
  });

  test("tells no page it goes on to where the client came from: the address carries the token", () => {
    expect(source).toContain('referrer: "no-referrer"');
  });

  test("asks the loader for the language of its own address and renders what it answers", () => {
    expect(source).toContain("loadPayPage(");
    expect(source).toContain('locale === "es" ? "es" : "en"');
    expect(source).toContain("<PayPageContent data={data} />");
  });

  test("the page and its loader only read: no write on any table", () => {
    const loader = readFileSync(
      join(import.meta.dir, "../../../../lib/bookings/pay-page.ts"),
      "utf8",
    );
    for (const text of [source, loader]) {
      expect(text).not.toMatch(/\.(insert|update|upsert|delete)\(/);
      expect(text).not.toContain(".rpc(");
    }
    // The only tables it names, and only to select from them.
    const named = [...loader.matchAll(/\.from\(\s*"(\w+)"\s*\)/g)].map(
      (match) => match[1],
    );
    expect(named.sort()).toEqual(["bookings", "service_tiers"]);
    expect(loader).not.toMatch(/\.from\(\s*"\w+"\s*\)(?!\s*\.select\()/);
  });
});
