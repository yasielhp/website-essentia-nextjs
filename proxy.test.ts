import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { NextRequest } from "next/server";

/**
 * `proxy.ts` run for real on real `NextRequest`s, with the Auth server's
 * client replaced by a script. What is pinned: the maintenance switch comes
 * first and spares webhooks and cron; the session refresh happens BEFORE the
 * response is built, and its cookies reach both the response (the browser) and
 * the request the page renders with (what Next forwards in
 * `x-middleware-set-cookie`); a refused refresh token clears the session and
 * an outage leaves it alone; nothing is set when nothing changed.
 */

type Answer = {
  data: {
    session: {
      access_token: string;
      refresh_token: string;
      user: { id: string; email: string };
    } | null;
  };
  error: { status?: number; code?: string; name?: string } | null;
};

let refreshCalls: string[] = [];
let answer: () => Promise<Answer> = async () => {
  throw new Error("no refresh expected");
};

const realPublic = { ...(await import("@/lib/auth-client")) };
mock.module("@/lib/auth-client", () => ({
  ...realPublic,
  createAuthClient: () => ({
    refreshSession: async ({ refresh_token }: { refresh_token: string }) => {
      refreshCalls.push(refresh_token);
      return answer();
    },
  }),
}));

const savedMaintenance = process.env.MAINTENANCE_MODE;
afterAll(() => {
  mock.module("@/lib/auth-client", () => realPublic);
  if (savedMaintenance === undefined) delete process.env.MAINTENANCE_MODE;
  else process.env.MAINTENANCE_MODE = savedMaintenance;
});

const { proxy, config } = await import("./proxy");
const { resetRefreshShare } = await import("@/lib/auth-session");

function jwt(exp: number): string {
  const b64 = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${b64({ alg: "HS256" })}.${b64({ exp })}.sig`;
}
const nowS = () => Math.floor(Date.now() / 1000);

function request(path: string, cookie = "", init: Record<string, string> = {}) {
  return new NextRequest(`https://example.test${path}`, {
    headers: { ...(cookie ? { cookie } : {}), ...init },
  });
}

const setCookies = (response: Response) => response.headers.getSetCookie();

beforeEach(() => {
  delete process.env.MAINTENANCE_MODE;
  refreshCalls = [];
  answer = async () => {
    throw new Error("no refresh expected");
  };
  resetRefreshShare();
});

describe("maintenance", () => {
  test("on: pages, actions and APIs get 503 and nothing else runs (no refresh)", async () => {
    process.env.MAINTENANCE_MODE = "1";
    const cookie = "essentia_refresh_token=r1";

    const page = await proxy(request("/es/reserva", cookie));
    expect(page.status).toBe(503);
    expect(page.headers.get("retry-after")).toBeTruthy();
    expect(setCookies(page)).toEqual([]);

    const action = await proxy(
      request("/booking", cookie, { "next-action": "abc" }),
    );
    expect(action.status).toBe(503);
    expect(action.headers.get("content-type")).toContain("text/plain");

    const api = await proxy(request("/api/checkout/booking-session", cookie));
    expect(api.status).toBe(503);
    expect(await api.json()).toEqual({ error: "maintenance" });

    const dashboard = await proxy(request("/dashboard", cookie));
    expect(dashboard.status).toBe(503);

    expect(refreshCalls).toEqual([]);
  });

  test("on: ONLY webhooks go through untouched; cron jobs get the 503 too", async () => {
    process.env.MAINTENANCE_MODE = "true";
    for (const path of ["/api/webhooks/redsys", "/api/webhooks/whatsapp"]) {
      const response = await proxy(request(path));
      expect(response.status).toBe(200);
      expect(response.headers.get("x-pathname")).toBe(path);
    }
    for (const path of [
      "/api/cron/campaigns",
      "/api/cron/booking-reminders",
      "/api/cron/whatsapp-templates",
    ]) {
      const response = await proxy(request(path));
      expect(response.status).toBe(503);
      expect(response.headers.get("retry-after")).toBeTruthy();
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({ error: "maintenance" });
    }
    expect(refreshCalls).toEqual([]);
  });

  test("off (unset, 0, false): everything goes through", async () => {
    for (const value of [undefined, "0", "false", ""]) {
      if (value === undefined) delete process.env.MAINTENANCE_MODE;
      else process.env.MAINTENANCE_MODE = value;
      const response = await proxy(request("/dashboard"));
      expect(response.status).toBe(200);
    }
  });
});

describe("session refresh", () => {
  const stale = () => jwt(nowS() - 30);

  test("no cookies: nothing is asked and nothing is set", async () => {
    const response = await proxy(request("/dashboard"));
    expect(response.status).toBe(200);
    expect(setCookies(response)).toEqual([]);
    expect(refreshCalls).toEqual([]);
  });

  test("a fresh access token: nothing is asked and nothing is set", async () => {
    const response = await proxy(
      request(
        "/dashboard",
        `essentia_access_token=${jwt(nowS() + 3600)}; essentia_refresh_token=r1`,
      ),
    );
    expect(setCookies(response)).toEqual([]);
    expect(refreshCalls).toEqual([]);
  });

  for (const path of ["/dashboard/bookings", "/account", "/es/reserva", "/"]) {
    test(`an expired access token is renewed on ${path}: the browser gets both cookies and the page renders with them`, async () => {
      const fresh = jwt(nowS() + 3600);
      answer = async () => ({
        data: {
          session: {
            access_token: fresh,
            refresh_token: "r2",
            user: { id: "u1", email: "ana@example.com" },
          },
        },
        error: null,
      });

      const response = await proxy(
        request(
          path,
          `essentia_access_token=${stale()}; essentia_refresh_token=r1`,
        ),
      );

      expect(refreshCalls).toEqual(["r1"]);

      // What the browser stores.
      const set = setCookies(response);
      const access = set.find((c) => c.startsWith("essentia_access_token="));
      const refresh = set.find((c) => c.startsWith("essentia_refresh_token="));
      expect(access).toContain(fresh);
      expect(access).not.toMatch(/httponly/i);
      expect(access).toMatch(/path=\//i);
      expect(access).toMatch(/samesite=lax/i);
      expect(refresh).toContain("essentia_refresh_token=r2");
      expect(refresh).toMatch(/httponly/i);
      expect(refresh).toMatch(/max-age=604800/i);

      // What the page renders with: Next forwards the middleware's cookies to
      // the request through this header, so the render sees the NEW token.
      const forwarded = response.headers.get("x-middleware-set-cookie") ?? "";
      expect(forwarded).toContain(fresh);
      expect(forwarded).toContain("essentia_refresh_token=r2");
    });
  }

  test("a missing access cookie with a refresh cookie (it vanishes at expiry) is renewed", async () => {
    answer = async () => ({
      data: {
        session: {
          access_token: jwt(nowS() + 3600),
          refresh_token: "r2",
          user: { id: "u1", email: "ana@example.com" },
        },
      },
      error: null,
    });
    const response = await proxy(
      request("/account", "essentia_refresh_token=r1"),
    );
    expect(refreshCalls).toEqual(["r1"]);
    expect(setCookies(response)).toHaveLength(2);
  });

  test("a refused refresh token clears the session cookies", async () => {
    answer = async () => ({
      data: { session: null },
      error: { status: 400, code: "refresh_token_already_used" },
    });
    const response = await proxy(
      request(
        "/dashboard",
        `essentia_access_token=${stale()}; essentia_refresh_token=r1`,
      ),
    );
    const set = setCookies(response);
    expect(set).toHaveLength(2);
    for (const cookie of set) {
      expect(cookie).toMatch(/max-age=0/i);
      expect(cookie).toMatch(/^essentia_(access|refresh)_token=;/);
    }
  });

  for (const [label, error] of [
    ["a gateway 401 with no GoTrue code (a rotated anon key)", { status: 401 }],
    ["a gateway 404 (no route during a redeploy)", { status: 404 }],
    ["a gateway 403", { status: 403 }],
    [
      "a body that is not GoTrue's JSON",
      { name: "AuthUnknownError", message: "<html>Bad Gateway</html>" },
    ],
    ["a timeout of the client", { name: "AuthRetryableFetchError", status: 0 }],
  ] as const) {
    test(`${label} is NOT the session ending: the cookies stay`, async () => {
      answer = async () => ({ data: { session: null }, error });
      const response = await proxy(
        request(
          "/dashboard",
          `essentia_access_token=${stale()}; essentia_refresh_token=r1`,
        ),
      );
      expect(response.status).toBe(200);
      expect(setCookies(response)).toEqual([]);
    });
  }

  test("an outage leaves the cookies alone", async () => {
    answer = async () => ({
      data: { session: null },
      error: { name: "AuthRetryableFetchError", status: 503 },
    });
    const response = await proxy(
      request("/dashboard", "essentia_refresh_token=r1"),
    );
    expect(response.status).toBe(200);
    expect(setCookies(response)).toEqual([]);
  });

  test("the old backend's cookies are deleted when seen, and no refresh is made for them", async () => {
    const response = await proxy(
      request("/", "insforge_access_token=old; insforge_refresh_token=older"),
    );
    // (next-intl sets its own locale cookie on a public page.)
    const set = setCookies(response).filter(
      (c) => !c.startsWith("NEXT_LOCALE"),
    );
    expect(set.map((c) => c.split("=")[0]).sort()).toEqual([
      "insforge_access_token",
      "insforge_refresh_token",
    ]);
    for (const cookie of set) expect(cookie).toMatch(/max-age=0/i);
    expect(refreshCalls).toEqual([]);
  });

  test("the pathname is exposed as before", async () => {
    const response = await proxy(request("/dashboard/users"));
    expect(response.headers.get("x-pathname")).toBe("/dashboard/users");
  });
});

describe("the browser's own refresh endpoint", () => {
  const pair = () => ({
    data: {
      session: {
        access_token: jwt(nowS() + 3600),
        refresh_token: "r2",
        user: { id: "u1", email: "ana@example.com" },
      },
    },
    error: null,
  });

  test("proxy.ts does not exchange anything for POST /api/auth/refresh", async () => {
    answer = async () => pair();
    const response = await proxy(
      request(
        "/api/auth/refresh",
        `essentia_access_token=${jwt(nowS() - 30)}; essentia_refresh_token=r1`,
      ),
    );
    expect(response.status).toBe(200);
    expect(refreshCalls).toEqual([]);
    expect(setCookies(response)).toEqual([]);
    expect(response.headers.get("x-pathname")).toBe("/api/auth/refresh");
  });

  test("proxy and route on ONE request rotate the token exactly once, and the browser gets one pair", async () => {
    answer = async () => pair();
    const { POST } = await import("./app/api/auth/refresh/route");
    const incoming = request(
      "/api/auth/refresh",
      "essentia_refresh_token=r1; insforge_access_token=old",
    );
    const passed = await proxy(incoming);
    // What the route sees is the request as the proxy left it.
    const routeResponse = await POST(incoming);

    expect(refreshCalls).toEqual(["r1"]);
    expect(routeResponse.status).toBe(200);
    const all = [...setCookies(passed), ...setCookies(routeResponse)];
    expect(
      all.filter((c) => c.startsWith("essentia_refresh_token=r2")),
    ).toHaveLength(1);
    expect(
      all.filter((c) => c.startsWith("essentia_access_token=")),
    ).toHaveLength(1);
  });
});

describe("a Server Action after an hour of idling", () => {
  test("the renewed access cookie reaches the action through x-middleware-set-cookie, which Next merges into cookies()", async () => {
    const fresh = jwt(nowS() + 3600);
    answer = async () => ({
      data: {
        session: {
          access_token: fresh,
          refresh_token: "r2",
          user: { id: "u1", email: "ana@example.com" },
        },
      },
      error: null,
    });
    // The access cookie is GONE (it expires with the token): only the
    // httpOnly refresh cookie is sent, as for an action posted to the page.
    for (const path of ["/dashboard/bookings", "/es/reserva"]) {
      refreshCalls = [];
      resetRefreshShare();
      const response = await proxy(
        request(path, "essentia_refresh_token=r1", { "next-action": "abc" }),
      );
      expect(refreshCalls).toEqual(["r1"]);
      // Next (async-storage/request-store.js, mergeMiddlewareCookies) reads
      // this header into the cookie store the action's `cookies()` returns.
      const forwarded = response.headers.get("x-middleware-set-cookie") ?? "";
      expect(forwarded).toContain(`essentia_access_token=${fresh}`);
    }
  });
});

describe("matcher", () => {
  test("keeps the exclusions: the public promo route, Sentry's tunnel, assets", () => {
    const [matcher] = config.matcher;
    const regex = new RegExp(`^${matcher}$`);
    expect(regex.test("/api/promo-modal")).toBe(false);
    expect(regex.test("/api/promo-modal/x")).toBe(false);
    expect(regex.test("/monitoring")).toBe(false);
    expect(regex.test("/_next/static/x.js")).toBe(false);
    expect(regex.test("/logo.svg")).toBe(false);
    expect(regex.test("/dashboard")).toBe(true);
    expect(regex.test("/api/auth/refresh")).toBe(true);
    expect(regex.test("/api/webhooks/redsys")).toBe(true);
  });
});
