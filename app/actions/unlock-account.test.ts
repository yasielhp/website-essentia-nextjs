import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { installHarness, type Harness } from "@/lib/testing/harness";

/** The link of the lock e-mail: it opens a locked account once, in time. */

const TOKEN = "00000000-0000-4000-8000-0000000000aa";

let h: Harness;
let unlockAccount: typeof import("./unlock-account").unlockAccount;
const realHeaders = { ...(await import("next/headers")) };

beforeAll(async () => {
  h = await installHarness("unlock-account");
  mock.module("next/headers", () => ({
    ...realHeaders,
    headers: async () => new Headers({ "x-forwarded-for": "203.0.113.4" }),
  }));
  ({ unlockAccount } = await import("./unlock-account"));
});

afterAll(() => {
  h.restore();
  mock.module("next/headers", () => realHeaders);
});

beforeEach(() => {
  h.reset({
    account_locks: [
      {
        email: "ana@example.test",
        unlock_token: TOKEN,
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        unlocked_at: null,
      },
    ],
  });
});

describe("unlockAccount", () => {
  test("opens once; the second time the link is worth nothing", async () => {
    expect(await unlockAccount(TOKEN)).toEqual({ status: "unlocked" });
    expect(h.rows("account_locks")[0]!.unlocked_at).toBeTruthy();
    expect(await unlockAccount(TOKEN)).toEqual({ status: "invalid" });
    expect(h.rows("auth_events")).toHaveLength(1);
  });

  test("an expired link says so and does not unlock", async () => {
    h.rows("account_locks")[0]!.expires_at = "2000-01-01T00:00:00Z";
    expect(await unlockAccount(TOKEN)).toEqual({ status: "expired" });
  });

  test("anything that is not a token never reaches the database", async () => {
    let queries = 0;
    h.state.fail = () => (queries++, false);
    for (const value of ["", "1", "%", `${TOKEN}x`]) {
      expect(await unlockAccount(value)).toEqual({ status: "invalid" });
    }
    expect(queries).toBe(0);
  });
});
