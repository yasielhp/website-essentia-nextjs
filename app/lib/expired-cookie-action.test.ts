import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { NextRequest } from "next/server";
import {
  RequestCookies,
  ResponseCookies,
} from "next/dist/compiled/@edge-runtime/cookies";

/**
 * The whole path of a Server Action posted after an hour of idling: the access
 * cookie has vanished with its token, only the httpOnly refresh cookie is
 * sent, and the action receives `null` as its token.
 *
 *   proxy.ts (exchanges the refresh cookie, forwards the new cookies)
 *     -> Next merges `x-middleware-set-cookie` into the request's cookie store
 *     -> the action's `authenticate(null)` reads `cookies()`.
 *
 * The middle step is Next's own (`mergeMiddlewareCookies` in
 * `next/dist/server/async-storage/request-store.js`, read, not run here): the
 * test reproduces it with Next's own cookie classes. proxy.ts and auth-guard.ts
 * run for real; the Auth server and the database are scripts.
 */

let refreshCalls: string[] = [];
let refreshOutcome: "ok" | "rejected" | "down" = "ok";
const verified: string[] = [];

const FRESH = (() => {
  const b64 = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${b64({ alg: "HS256" })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;
})();

const real = {
  auth: { ...(await import("@/lib/auth-client")) },
  admin: { ...(await import("@/lib/insforge-admin")) },
  headers: { ...(await import("next/headers")) },
};

let actionCookies: RequestCookies | null = null;

mock.module("@/lib/auth-client", () => ({
  ...real.auth,
  createAuthClient: () => ({
    refreshSession: async ({ refresh_token }: { refresh_token: string }) => {
      refreshCalls.push(refresh_token);
      if (refreshOutcome === "down") {
        return {
          data: { session: null },
          error: { name: "AuthRetryableFetchError", status: 0 },
        };
      }
      if (refreshOutcome === "rejected") {
        return {
          data: { session: null },
          error: { status: 400, code: "refresh_token_already_used" },
        };
      }
      return {
        data: {
          session: {
            access_token: FRESH,
            refresh_token: "r2",
            user: { id: "u1", email: "ana@example.com" },
          },
        },
        error: null,
      };
    },
    getUser: async (token: string) => {
      verified.push(token);
      return token === FRESH
        ? {
            data: { user: { id: "u1", email: "ana@example.com" } },
            error: null,
          }
        : { data: { user: null }, error: { status: 401, code: "bad_jwt" } };
    },
  }),
}));
mock.module("@/lib/insforge-admin", () => ({
  ...real.admin,
  getAdminClient: () => ({
    database: {
      from: () => ({
        select: () => ({
          eq: () => ({
            single: async () => ({
              data: { role: "admin", email: "ana@example.com" },
              error: null,
            }),
          }),
        }),
      }),
    },
  }),
}));
mock.module("next/headers", () => ({
  ...real.headers,
  cookies: async () => {
    if (!actionCookies) throw new Error("outside a request scope");
    return {
      get: (name: string) => actionCookies!.get(name),
    };
  },
}));

afterAll(() => {
  mock.module("@/lib/auth-client", () => real.auth);
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("next/headers", () => real.headers);
});

const { proxy } = await import("../../proxy");
const { authenticate } = await import("@/lib/auth-guard");
const { resetRefreshShare } = await import("@/lib/auth-session");

/** What Next does to the request an action runs in (request-store.js). */
function cookiesSeenByAction(request: NextRequest, response: Response) {
  const store = new RequestCookies(request.headers);
  const forwarded = response.headers.get("x-middleware-set-cookie");
  if (forwarded) {
    const headers = new Headers();
    for (const part of forwarded.split(/,(?=\s*[^;,=\s]+=)/)) {
      headers.append("set-cookie", part);
    }
    for (const cookie of new ResponseCookies(headers).getAll()) {
      store.set(cookie);
    }
  }
  return store;
}

const action = (cookie: string) =>
  new NextRequest("https://example.test/dashboard/bookings", {
    method: "POST",
    headers: { cookie, "next-action": "abc" },
  });

beforeEach(() => {
  refreshCalls = [];
  verified.length = 0;
  refreshOutcome = "ok";
  actionCookies = null;
  resetRefreshShare();
});

describe("an action posted with only the refresh cookie", () => {
  test("succeeds: the proxy renewed the session for THIS request and authenticate(null) uses it", async () => {
    const request = action("essentia_refresh_token=r1");
    const response = await proxy(request);
    actionCookies = cookiesSeenByAction(request, response);

    const context = await authenticate(null);
    expect(context).toMatchObject({ userId: "u1", role: "admin" });
    expect(refreshCalls).toEqual(["r1"]);
    expect(verified).toEqual([FRESH]);
  });

  test("a session the Auth server refused gives an action nothing: 401", async () => {
    refreshOutcome = "rejected";
    const request = action("essentia_refresh_token=r1");
    const response = await proxy(request);
    actionCookies = cookiesSeenByAction(request, response);

    await expect(authenticate(null)).rejects.toMatchObject({ status: 401 });
    expect(verified).toEqual([]);
  });

  test("an Auth server that is down gives an action nothing either (and the cookies stay)", async () => {
    refreshOutcome = "down";
    const request = action("essentia_refresh_token=r1");
    const response = await proxy(request);
    expect(response.headers.getSetCookie()).toEqual([]);
    actionCookies = cookiesSeenByAction(request, response);

    await expect(authenticate(null)).rejects.toMatchObject({ status: 401 });
  });

  test("no cookies at all (a visitor): nothing is exchanged and the action gets nothing", async () => {
    const request = new NextRequest("https://example.test/dashboard/bookings", {
      method: "POST",
      headers: { "next-action": "abc" },
    });
    const response = await proxy(request);
    actionCookies = cookiesSeenByAction(request, response);
    expect(refreshCalls).toEqual([]);
    await expect(authenticate(null)).rejects.toMatchObject({ status: 401 });
  });
});
