import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import createMiddleware from "next-intl/middleware";
import { NextRequest, NextResponse } from "next/server";
import { routing } from "./i18n/routing";

/**
 * `proxy.ts` run for real on real `NextRequest`s, with only the session
 * refresh of `@insforge/sdk` replaced by a probe. What is pinned:
 *
 * - `MAINTENANCE_MODE` on: pages, server actions, APIs and the cron jobs get
 *   the 503 (with `Retry-After` and no caching) and NOTHING else runs: no
 *   session refresh, no cookie touched. Only `/api/webhooks/*` carries on.
 * - `MAINTENANCE_MODE` unset (or anything but `1` / `true`): the proxy is
 *   exactly what it was before the switch existed. This is proved against a
 *   reference copy of the pre-switch logic, for every kind of path, with the
 *   session cookies present: same status, same headers, same cookies, and the
 *   session refresh asked once with the request's and the response's own
 *   cookie jars.
 */

type SessionArgs = {
  requestCookies: { getAll(): { name: string; value: string }[] };
  responseCookies: { set(name: string, value: string): unknown };
};

let sessionCalls: SessionArgs[] = [];

/**
 * Stands for the SDK's `updateSession`: it records what it was handed and
 * writes one cookie into the response, so a test can see the cookies of the
 * refresh reach the browser (or, in maintenance, not).
 */
const updateSession = async (args: SessionArgs) => {
  sessionCalls.push(args);
  args.responseCookies.set("probe_session", "refreshed");
};

const realMiddleware = { ...(await import("@insforge/sdk/ssr/middleware")) };
mock.module("@insforge/sdk/ssr/middleware", () => ({
  ...realMiddleware,
  updateSession,
}));

const savedMaintenance = process.env.MAINTENANCE_MODE;
afterAll(() => {
  mock.module("@insforge/sdk/ssr/middleware", () => realMiddleware);
  if (savedMaintenance === undefined) delete process.env.MAINTENANCE_MODE;
  else process.env.MAINTENANCE_MODE = savedMaintenance;
});

const { proxy, config } = await import("./proxy");

/**
 * The proxy as it was before the maintenance switch (the body of `proxy.ts`
 * at the commit this branch started from), written out here so the claim
 * "nothing changes when the variable is unset" is a comparison and not a
 * belief. If `proxy.ts` ever changes on purpose, change this with it.
 */
const referenceIntl = createMiddleware(routing);
const NON_LOCALE = /^\/(dashboard|account|api|oauth)(\/|$)/;
async function referenceProxy(request: NextRequest) {
  const response = NON_LOCALE.test(request.nextUrl.pathname)
    ? NextResponse.next({ request })
    : referenceIntl(request);
  response.headers.set("x-pathname", request.nextUrl.pathname);
  await updateSession({
    requestCookies: request.cookies,
    responseCookies: response.cookies,
  });
  return response;
}

// Fake values only: these are the shapes of a signed-in browser, not tokens.
const SESSION_COOKIE =
  "insforge_access_token=fake-access; insforge_refresh_token=fake-refresh";

function request(path: string, cookie = "", init: Record<string, string> = {}) {
  return new NextRequest(`https://example.test${path}`, {
    headers: { ...(cookie ? { cookie } : {}), ...init },
  });
}

const setCookies = (response: Response) => response.headers.getSetCookie();
const headerEntries = (response: Response) =>
  [...response.headers.entries()].sort(([a], [b]) => a.localeCompare(b));

beforeEach(() => {
  delete process.env.MAINTENANCE_MODE;
  sessionCalls = [];
});

describe("maintenance on", () => {
  test("pages, actions, APIs and the dashboard get the 503 and nothing else runs", async () => {
    process.env.MAINTENANCE_MODE = "1";

    const page = await proxy(request("/es/reserva", SESSION_COOKIE));
    expect(page.status).toBe(503);
    expect(page.headers.get("retry-after")).toBeTruthy();
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(await page.text()).toContain("We will be back in a few minutes");
    expect(setCookies(page)).toEqual([]);

    const action = await proxy(
      request("/booking", SESSION_COOKIE, { "next-action": "abc" }),
    );
    expect(action.status).toBe(503);
    expect(action.headers.get("content-type")).toContain("text/plain");
    expect(action.headers.get("cache-control")).toBe("no-store");

    const api = await proxy(
      request("/api/checkout/booking-session", SESSION_COOKIE),
    );
    expect(api.status).toBe(503);
    expect(await api.json()).toEqual({ error: "maintenance" });

    const dashboard = await proxy(request("/dashboard", SESSION_COOKIE));
    expect(dashboard.status).toBe(503);

    const account = await proxy(request("/account", SESSION_COOKIE));
    expect(account.status).toBe(503);

    // The session was never refreshed: a token spent now could not be written back.
    expect(sessionCalls).toEqual([]);
  });

  test("the cron jobs get the 503 too, as JSON, with Retry-After and no-store", async () => {
    process.env.MAINTENANCE_MODE = "true";
    for (const path of [
      "/api/cron/campaigns",
      "/api/cron/booking-reminders",
      "/api/cron/whatsapp-templates",
      "/api/cron/calendar-sync",
      "/api/cron/expire-bookings",
    ]) {
      const response = await proxy(request(path));
      expect(response.status).toBe(503);
      expect(response.headers.get("retry-after")).toBeTruthy();
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({ error: "maintenance" });
    }
    expect(sessionCalls).toEqual([]);
  });

  test("ONLY the webhooks carry on, through the usual proxy", async () => {
    process.env.MAINTENANCE_MODE = "1";
    for (const path of ["/api/webhooks/redsys", "/api/webhooks/whatsapp"]) {
      sessionCalls = [];
      const response = await proxy(request(path));
      expect(response.status).toBe(200);
      expect(response.headers.get("retry-after")).toBeNull();
      expect(response.headers.get("x-pathname")).toBe(path);
      expect(sessionCalls).toHaveLength(1);
    }
  });

  test("the gate looks at the path only: a look-alike of the webhooks is blocked", async () => {
    process.env.MAINTENANCE_MODE = "1";
    for (const path of ["/api/webhooksx", "/api/cronjob", "/es/api/webhooks"]) {
      expect((await proxy(request(path))).status).toBe(503);
    }
  });
});

describe("maintenance off: the proxy is what it was", () => {
  const PATHS = [
    "/",
    "/es",
    "/es/reserva",
    "/wellness",
    "/dashboard",
    "/dashboard/settings",
    "/account",
    "/oauth/callback",
    "/api/checkout/booking-session",
    "/api/cron/campaigns",
    "/api/webhooks/redsys",
    "/api/auth/refresh",
  ];

  // Unset, empty, and every value that is not exactly `1` or `true`.
  const OFF: (string | undefined)[] = [
    undefined,
    "",
    " ",
    "0",
    "false",
    "no",
    "off",
    "2",
    "enabled",
  ];

  for (const value of OFF) {
    test(`MAINTENANCE_MODE=${value === undefined ? "(unset)" : JSON.stringify(value)}: same answer as the proxy before the switch, on every kind of path`, async () => {
      if (value === undefined) delete process.env.MAINTENANCE_MODE;
      else process.env.MAINTENANCE_MODE = value;

      for (const path of PATHS) {
        for (const cookie of ["", SESSION_COOKIE]) {
          sessionCalls = [];
          const ours = await proxy(request(path, cookie));
          expect(sessionCalls).toHaveLength(1);

          sessionCalls = [];
          const before = await referenceProxy(request(path, cookie));
          expect(sessionCalls).toHaveLength(1);

          const label = `${path} (${cookie ? "signed in" : "anonymous"})`;
          expect({ label, status: ours.status }).toEqual({
            label,
            status: before.status,
          });
          expect({ label, headers: headerEntries(ours) }).toEqual({
            label,
            headers: headerEntries(before),
          });
          expect({ label, cookies: setCookies(ours) }).toEqual({
            label,
            cookies: setCookies(before),
          });
          // Nothing of the maintenance answer leaks in.
          expect(ours.headers.get("retry-after")).toBeNull();
        }
      }
    });
  }

  test("the session refresh is asked once, with the request's own cookies and the response's own, and its cookies reach the browser", async () => {
    for (const path of ["/es/reserva", "/dashboard", "/api/cron/campaigns"]) {
      sessionCalls = [];
      const incoming = request(path, SESSION_COOKIE);
      const requestJar = incoming.cookies;
      const response = await proxy(incoming);

      expect(sessionCalls).toHaveLength(1);
      expect(sessionCalls[0].requestCookies).toBe(requestJar);
      // The jar handed over is the answer's own: what the SDK writes is what
      // the browser gets.
      expect(
        setCookies(response).some((c) =>
          c.startsWith("probe_session=refreshed"),
        ),
      ).toBe(true);
      expect(response.headers.get("x-pathname")).toBe(path);
      // And the cookies the browser sent are as it sent them.
      expect(incoming.cookies.getAll().map((c) => c.name)).toEqual([
        "insforge_access_token",
        "insforge_refresh_token",
      ]);
    }
  });

  test("the environment variable is read at the moment of each request", async () => {
    process.env.MAINTENANCE_MODE = "1";
    expect((await proxy(request("/dashboard"))).status).toBe(503);
    process.env.MAINTENANCE_MODE = "0";
    expect((await proxy(request("/dashboard"))).status).toBe(200);
    delete process.env.MAINTENANCE_MODE;
    expect((await proxy(request("/dashboard"))).status).toBe(200);
  });
});

describe("matcher", () => {
  const regex = () => new RegExp(`^${config.matcher[0]}$`);

  test("lets the proxy see the paths the switch must gate: pages, the dashboard, APIs, cron and webhooks", () => {
    for (const path of [
      "/",
      "/es/reserva",
      "/dashboard",
      "/account",
      "/api/checkout/booking-session",
      "/api/cron/campaigns",
      "/api/cron/expire-bookings",
      "/api/webhooks/redsys",
      "/api/webhooks/whatsapp",
    ]) {
      expect(regex().test(path)).toBe(true);
    }
  });

  test("keeps the exclusions it always had: the public promo route, Sentry's tunnel, assets", () => {
    for (const path of [
      "/api/promo-modal",
      "/api/promo-modal/x",
      "/monitoring",
      "/_next/static/x.js",
      "/logo.svg",
      "/opengraph-image",
    ]) {
      expect(regex().test(path)).toBe(false);
    }
  });
});
