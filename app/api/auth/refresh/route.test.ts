import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { NextRequest } from "next/server";

/**
 * The browser's refresh endpoint, run for real with the Auth server's client
 * replaced by a script. The contract `app/lib/browser-token.ts` relies on:
 * 200 + `{ accessToken }` + both cookies; 401 for no session or a refused
 * token; 503 for an outage (cookies untouched).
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

let calls: string[] = [];
let answer: () => Promise<Answer> = async () => {
  throw new Error("no refresh expected");
};

const realPublic = { ...(await import("@/lib/auth-client")) };
mock.module("@/lib/auth-client", () => ({
  ...realPublic,
  createAuthClient: () => ({
    refreshSession: async ({ refresh_token }: { refresh_token: string }) => {
      calls.push(refresh_token);
      return answer();
    },
  }),
}));
afterAll(() => {
  mock.module("@/lib/auth-client", () => realPublic);
});

const { POST } = await import("./route");
const { resetRefreshShare } = await import("@/lib/auth-session");

const post = (cookie = "") =>
  POST(
    new NextRequest("https://example.test/api/auth/refresh", {
      method: "POST",
      headers: cookie ? { cookie } : {},
    }),
  );

beforeEach(() => {
  calls = [];
  resetRefreshShare();
  answer = async () => {
    throw new Error("no refresh expected");
  };
});

describe("POST /api/auth/refresh", () => {
  test("no refresh cookie: 401 and the Auth server is not asked", async () => {
    const response = await post();
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "no_session" });
    expect(calls).toEqual([]);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  test("a good refresh token: 200, the new access token in the body and both cookies set", async () => {
    answer = async () => ({
      data: {
        session: {
          access_token: "new-access",
          refresh_token: "new-refresh",
          user: { id: "u1", email: "ana@example.com" },
        },
      },
      error: null,
    });
    const response = await post("essentia_refresh_token=old-refresh");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ accessToken: "new-access" });
    expect(calls).toEqual(["old-refresh"]);

    const set = response.headers.getSetCookie();
    const access = set.find((c) => c.startsWith("essentia_access_token="));
    const refresh = set.find((c) => c.startsWith("essentia_refresh_token="));
    expect(access).toContain("new-access");
    expect(access).not.toMatch(/httponly/i);
    expect(refresh).toContain("new-refresh");
    expect(refresh).toMatch(/httponly/i);
  });

  test("the answer never carries the refresh token", async () => {
    answer = async () => ({
      data: {
        session: {
          access_token: "new-access",
          refresh_token: "new-refresh",
          user: { id: "u1", email: "ana@example.com" },
        },
      },
      error: null,
    });
    const response = await post("essentia_refresh_token=old-refresh");
    expect(JSON.stringify(await response.json())).not.toContain("refresh");
  });

  test("a refused token: 401 and both cookies deleted", async () => {
    answer = async () => ({
      data: { session: null },
      error: { status: 400, code: "refresh_token_not_found" },
    });
    const response = await post("essentia_refresh_token=dead");
    expect(response.status).toBe(401);
    const set = response.headers.getSetCookie();
    expect(set).toHaveLength(2);
    for (const cookie of set) expect(cookie).toMatch(/max-age=0/i);
  });

  test("an outage: 503 and the cookies are left alone", async () => {
    answer = async () => ({
      data: { session: null },
      error: { name: "AuthRetryableFetchError", status: 0 },
    });
    const response = await post("essentia_refresh_token=r1");
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "unavailable" });
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  for (const status of [401, 403, 404]) {
    test(`a gateway's ${status} with no GoTrue code is an outage, not the end of the session: 503 and the cookies stay`, async () => {
      answer = async () => ({
        data: { session: null },
        error: { status, message: "Invalid authentication credentials" },
      });
      const response = await post("essentia_refresh_token=r1");
      expect(response.status).toBe(503);
      expect(response.headers.getSetCookie()).toEqual([]);
    });
  }

  test("the old backend's cookies are deleted along the way", async () => {
    const response = await post(
      "insforge_access_token=old; insforge_refresh_token=older",
    );
    expect(response.status).toBe(401);
    const names = response.headers
      .getSetCookie()
      .map((c) => c.split("=")[0])
      .sort();
    expect(names).toEqual(["insforge_access_token", "insforge_refresh_token"]);
  });
});
