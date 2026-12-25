import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { installHarness, type Harness } from "@/lib/testing/harness";

/** The stored Google tokens: used while they live, renewed when they do not. */

let h: Harness;
let google: typeof import("./google-calendar");
let asked: string[] = [];
let answer: () => Response;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  h = await installHarness("google-calendar");
  google = await import("./google-calendar");
  globalThis.fetch = (async (url: string | URL | Request) => {
    asked.push(String(url));
    return answer();
  }) as unknown as typeof fetch;
});

afterAll(() => {
  globalThis.fetch = realFetch;
  h.restore();
});

const later = () => new Date(Date.now() + 3_600_000).toISOString();
const past = () => new Date(Date.now() - 1000).toISOString();

beforeEach(() => {
  asked = [];
  answer = () => Response.json({ access_token: "renewed", expires_in: 3600 });
  h.reset({
    service_configs: [
      {
        service_id: "svc",
        google_access_token: "stored",
        google_refresh_token: "refresh",
        google_token_expires_at: later(),
      },
    ],
    profiles: [
      {
        id: "p-1",
        role: "staff",
        google_access_token: "mine",
        google_refresh_token: "refresh",
        google_token_expires_at: later(),
      },
    ],
  });
});

describe.each([
  [
    "a service's",
    "service_configs",
    "stored",
    () => google.getValidAccessToken("svc"),
  ],
  ["a person's", "profiles", "mine", () => google.getStaffAccessToken("p-1")],
] as const)("%s token", (_who, table, stored, get) => {
  const row = () =>
    h.rows(table).find((r) => r.google_refresh_token !== undefined)!;

  test("alive, it is used and Google is not asked", async () => {
    expect(await get()).toBe(stored);
    expect(asked).toEqual([]);
  });

  test("expired, it is renewed and the new one kept", async () => {
    row().google_token_expires_at = past();
    expect(await get()).toBe("renewed");
    expect(row().google_access_token).toBe("renewed");
  });

  test("with nothing connected there is none", async () => {
    row().google_refresh_token = null;
    row().google_access_token = null;
    expect(await get()).toBeNull();
    expect(asked).toEqual([]);
  });

  test("a renewal Google refuses is none, and nothing is overwritten", async () => {
    row().google_token_expires_at = past();
    answer = () => new Response("invalid_grant", { status: 400 });
    expect(await get()).toBeNull();
    expect(row().google_access_token).toBe(stored);
  });
});

test("somebody who left the team has no calendar for bookings, whatever is stored", async () => {
  h.rows("profiles")[0]!.role = "contact";
  expect(await google.getStaffAccessToken("p-1")).toBeNull();
  expect(asked).toEqual([]);
});
