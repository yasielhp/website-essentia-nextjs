import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { NextRequest } from "next/server";
import { installHarness, type Harness } from "@/lib/testing/harness";

/**
 * Who may connect, disconnect and write to the centre's calendars: the real
 * routes and the real `auth-guard` and signed `state`, with Google and the
 * database replaced.
 */

let h: Harness;
let google: string[] = [];
const realGoogle = { ...(await import("@/lib/google-calendar")) };
const realSync = { ...(await import("@/lib/calendar-sync")) };
const beforeSecret = process.env.OAUTH_STATE_SECRET;

type Route = Record<string, (request: NextRequest) => Promise<Response>>;
const routes: Record<string, Route> = {};

beforeAll(async () => {
  process.env.OAUTH_STATE_SECRET = "a-test-secret-of-thirty-two-bytes!!";
  h = await installHarness("calendar-routes");
  mock.module("@/lib/google-calendar", () => ({
    ...realGoogle,
    getGoogleAuthUrl: (state: string) =>
      `https://google.example.test/?state=${encodeURIComponent(state)}`,
    exchangeCodeForTokens: async () => ({
      access_token: "new-access",
      refresh_token: "new-refresh",
      expires_in: 3600,
    }),
    getValidAccessToken: async () => "service-token",
    getStaffAccessToken: async () => "staff-token",
    getStaffServiceAccessToken: async () => null,
    getFreeBusy: async () => [{ start: "a", end: "b" }],
    createCalendarEvent: async () => (google.push("create"), "event-1"),
    updateCalendarEvent: async () => void google.push("update"),
    deleteCalendarEvent: async () => void google.push("delete"),
  }));
  mock.module("@/lib/calendar-sync", () => ({
    ...realSync,
    syncAllCalendars: async () => (
      google.push("all"),
      { calendars: 0, synced: 0, failed: 0, report: [] }
    ),
  }));
  for (const name of [
    "callback",
    "configs",
    "connect",
    "connect-user",
    "disconnect",
    "disconnect-user",
    "freebusy",
    "staff-services",
    "sync",
    "sync-all",
    "sync-user",
    "user-config",
  ]) {
    routes[name] = (await import(`./${name}/route`)) as unknown as Route;
  }
});

afterAll(() => {
  h.restore();
  mock.module("@/lib/google-calendar", () => realGoogle);
  mock.module("@/lib/calendar-sync", () => realSync);
  if (beforeSecret === undefined) delete process.env.OAUTH_STATE_SECRET;
  else process.env.OAUTH_STATE_SECRET = beforeSecret;
});

type Who = "anonymous" | "admin" | "staff" | "partner" | "contact";

beforeEach(() => {
  for (const who of ["admin", "staff", "partner", "contact"] as const)
    h.as(who);
  google = [];
  h.reset({
    service_configs: [
      {
        service_id: "manual-therapies",
        google_access_token: "centre",
        google_connected_email: "centre@example.test",
      },
    ],
    staff_services: [],
    bookings: [],
  });
});

function call(
  route: string,
  method: string,
  who: Who,
  options: { query?: string; body?: unknown } = {},
) {
  return routes[route]![method]!(
    new NextRequest(
      `https://shop.example.test/api/google/calendar/${route}${options.query ?? ""}`,
      {
        method,
        headers:
          who === "anonymous"
            ? {}
            : { authorization: `Bearer ${h.as(who).token}` },
        ...(options.body ? { body: JSON.stringify(options.body) } : {}),
      },
    ),
  );
}

const OUT: Who[] = ["anonymous", "contact"];
const NOT_ADMIN: Who[] = [...OUT, "partner", "staff"];

const refused: [string, string, Who[], Parameters<typeof call>[3]?][] = [
  ["connect", "POST", NOT_ADMIN, { body: { service_id: "manual-therapies" } }],
  [
    "disconnect",
    "DELETE",
    NOT_ADMIN,
    { query: "?service_id=manual-therapies" },
  ],
  ["sync", "POST", NOT_ADMIN, { body: { service_id: "manual-therapies" } }],
  ["sync-all", "POST", NOT_ADMIN],
  ["configs", "GET", OUT],
  [
    "connect-user",
    "POST",
    OUT,
    { body: { staff_id: "x", return_to: "/dashboard" } },
  ],
  ["disconnect-user", "DELETE", OUT, { query: "?staff_id=x" }],
  ["sync-user", "POST", OUT, { body: { staff_id: "x" } }],
  ["user-config", "GET", OUT, { query: "?staff_id=x" }],
  ["staff-services", "GET", OUT, { query: "?staff_id=x" }],
];

describe("who is refused", () => {
  for (const [route, method, who, options] of refused) {
    test(`${method} ${route}: ${who.join(", ")}`, async () => {
      for (const person of who) {
        const res = await call(route, method, person, options);
        expect([401, 403]).toContain(res.status);
      }
      expect(h.state.writes).toEqual([]);
      expect(google).toEqual([]);
    });
  }

  for (const [route, method, options] of [
    [
      "connect-user",
      "POST",
      { body: { staff_id: "other", return_to: "/dashboard" } },
    ],
    ["disconnect-user", "DELETE", { query: "?staff_id=other" }],
    ["sync-user", "POST", { body: { staff_id: "other" } }],
    ["user-config", "GET", { query: "?staff_id=other" }],
    ["staff-services", "GET", { query: "?staff_id=other" }],
  ] as const) {
    test(`${route}: a member of staff or a partner cannot act for somebody else`, async () => {
      for (const person of ["staff", "partner"] as const) {
        const res = await call(route, method, person, options);
        expect(res.status).toBe(403);
      }
      expect(h.state.writes).toEqual([]);
      expect(google).toEqual([]);
    });
  }
});

describe("what the allowed call does", () => {
  test("disconnecting her own calendar clears only her tokens", async () => {
    const staff = h.as("staff");
    const res = await call("disconnect-user", "DELETE", "staff", {
      query: `?staff_id=${staff.id}`,
    });
    expect(res.status).toBe(200);
    expect(h.state.writes[0]!.rows.map((r) => r.id)).toEqual([staff.id]);
    expect(h.rows("service_configs")).toHaveLength(1);
  });

  test("an administrator disconnects a service", async () => {
    await call("disconnect", "DELETE", "admin", {
      query: "?service_id=manual-therapies",
    });
    expect(h.rows("service_configs")).toEqual([]);
  });

  test("a consent address is only given to go back inside the dashboard", async () => {
    const res = await call("connect-user", "POST", "admin", {
      body: { staff_id: "x", return_to: "https://evil.example.test" },
    });
    expect(res.status).toBe(400);
  });

  test("a partner cannot disconnect the centre's service calendar through her own id", async () => {
    await call("disconnect-user", "DELETE", "partner", {
      query: `?staff_id=${h.as("partner").id}&service_id=manual-therapies`,
    });
    expect(h.rows("service_configs")).toHaveLength(1);
  });

  test("a partner cannot bind a service's calendar to her own Google account", async () => {
    const res = await call("connect-user", "POST", "partner", {
      body: {
        staff_id: h.as("partner").id,
        service_id: "manual-therapies",
        return_to: "/dashboard/account",
      },
    });
    expect(res.status).toBe(403);
  });

  test("somebody assigned to the service still connects and disconnects it, as her account page offers", async () => {
    const me = h.as("partner").id;
    h.rows("staff_services").push({
      staff_id: me,
      service_id: "manual-therapies",
    });
    const res = await call("connect-user", "POST", "partner", {
      body: {
        staff_id: me,
        service_id: "manual-therapies",
        return_to: "/dashboard/account",
      },
    });
    expect(res.status).toBe(200);
    await call("disconnect-user", "DELETE", "partner", {
      query: `?staff_id=${me}&service_id=manual-therapies`,
    });
    expect(h.rows("service_configs")).toEqual([]);
  });
});

describe("the callback Google calls", () => {
  const realFetch = globalThis.fetch;
  const callback = async (state: string, cookie?: string) => {
    globalThis.fetch = (async () =>
      Response.json({ email: "me@example.test" })) as unknown as typeof fetch;
    try {
      return await routes.callback!.GET!(
        new NextRequest(
          `https://shop.example.test/api/google/calendar/callback?code=c&state=${encodeURIComponent(state)}`,
          { headers: cookie ? { cookie } : {} },
        ),
      );
    } finally {
      globalThis.fetch = realFetch;
    }
  };

  test("a state this server did not sign, or one that was altered, stores nothing", async () => {
    const { signState } = await import("@/lib/oauth-state");
    const signed = signState("manual-therapies");
    for (const state of ["manual-therapies", `${signed}x`, `x${signed}`]) {
      const res = await callback(state);
      expect(res.headers.get("location")).toContain("error=invalid_state");
    }
    expect(h.state.writes).toEqual([]);
  });

  /** Starts a connection, and hands back what Google and the browser hold. */
  async function started() {
    const staff = h.as("staff");
    const res = await call("connect-user", "POST", "staff", {
      body: { staff_id: staff.id, return_to: "/dashboard/account" },
    });
    const { url } = (await res.json()) as { url: string };
    return {
      staff,
      state: new URL(url).searchParams.get("state")!,
      cookie: res.headers.get("set-cookie")!.split(";")[0]!,
      attributes: res.headers.get("set-cookie")!,
    };
  }

  test("the browser that started it stores the tokens on what it names", async () => {
    const { staff, state, cookie, attributes } = await started();
    expect(attributes).toContain("HttpOnly");
    expect(attributes.toLowerCase()).toContain("samesite=lax");
    const res = await callback(state, cookie);
    expect(res.headers.get("location")).toContain("calendar_connected=1");
    expect(h.state.writes.map((w) => w.table)).toEqual(["profiles"]);
    expect(h.state.writes[0]!.rows.map((r) => r.id)).toEqual([staff.id]);
  });

  test("a colleague sent to Google with somebody else's address gives nothing away", async () => {
    const mine = await started();
    const theirs = await started();
    for (const cookie of [undefined, theirs.cookie]) {
      const res = await callback(mine.state, cookie);
      expect(res.headers.get("location")).toContain("error=invalid_state");
    }
    expect(h.state.writes).toEqual([]);
  });
});
