import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { installHarness, type Harness } from "@/lib/testing/harness";

/**
 * The counting half of the sign-in, on real rows. `auth.test.ts` replaces this
 * module to drive the actions, so nothing ran its rules until now.
 */

let h: Harness;
let s: typeof import("./auth-security");

beforeAll(async () => {
  h = await installHarness("auth-security");
  s = await import("./auth-security");
});

afterAll(() => h.restore());

beforeEach(() => h.reset({ auth_events: [], account_locks: [] }));

const MAIL = "ana@example.test";

let clock = 0;

/** `outcomes` from the oldest to the newest, all of them a few minutes ago. */
function history(outcomes: string[], over: Record<string, unknown> = {}) {
  outcomes.forEach((outcome) =>
    h.rows("auth_events").push({
      email: MAIL,
      ip: "203.0.113.4",
      outcome,
      // Each after the one before, all inside the window.
      created_at: new Date(Date.now() - 600_000 + ++clock * 100).toISOString(),
      ...over,
    }),
  );
}

const times = (n: number, outcome: string) => Array<string>(n).fill(outcome);

describe("failed sign-ins", () => {
  test("count since the last success, or the last password reset", async () => {
    history([
      ...times(4, "bad_password"),
      "success",
      ...times(2, "bad_password"),
    ]);
    expect(await s.accountFailures(MAIL)).toBe(2);
    history(["reset_success"]);
    expect(await s.accountFailures(MAIL)).toBe(0);
  });

  test("older than the window do not count, nor another person's", async () => {
    history(times(5, "bad_password"), {
      created_at: new Date(Date.now() - 16 * 60_000).toISOString(),
    });
    history(times(3, "bad_password"), { email: "other@example.test" });
    expect(await s.accountFailures(MAIL)).toBe(0);
  });

  test("one connection is shut at twenty, across any addresses, and a success does not forgive it", async () => {
    history(times(19, "unknown_email"), { email: "x@example.test" });
    history(["success"]);
    expect(await s.ipOverCeiling("203.0.113.4")).toBe(false);
    history(["bad_password"]);
    expect(await s.ipOverCeiling("203.0.113.4")).toBe(true);
    expect(await s.ipOverCeiling(null)).toBe(false);
  });

  test("rows that are not failures never push the failures out of the count", async () => {
    history(times(4, "bad_password"));
    history(times(300, "verify_throttled"));
    history(times(300, "rate_limited"));
    expect(await s.accountFailures(MAIL)).toBe(4);
    history(times(16, "unknown_email"), { email: "x@example.test" });
    history(times(300, "rate_limited"));
    expect(await s.ipOverCeiling("203.0.113.4")).toBe(true);
  });

  test("the link of the notice forgives them", async () => {
    history([...times(5, "bad_password"), "unlocked"]);
    expect(await s.accountFailures(MAIL)).toBe(0);
  });

  test("the wait grows with them and stops growing", () => {
    expect([0, 1, 2, 3, 4, 40].map(s.backoffMs)).toEqual([
      0, 0, 2000, 5000, 8000, 8000,
    ]);
  });
});

describe("the six-digit codes", () => {
  test("each flow has its own budget", async () => {
    history([...times(3, "reset_requested"), "verify_bad_code"]);
    history(["reset_bad_code", "reset_bad_code"]);
    expect(await s.codeRequests("reset", MAIL)).toBe(3);
    expect(await s.codeRequests("verify", MAIL)).toBe(0);
    expect(await s.codeFailures("reset", MAIL)).toBe(2);
    expect(await s.codeFailures("verify", MAIL)).toBe(1);
  });
});

describe("an attempt is spent before it is checked", () => {
  const open = () =>
    s.openAttempt({
      email: MAIL,
      outcome: "reset_bad_code",
      ip: "203.0.113.4",
      userAgent: null,
    });

  test("of thirty sent at once, no more than the limit go on", async () => {
    const passed = await Promise.all(
      Array.from({ length: 30 }, async () => {
        const attempt = await open();
        return (
          (await s.codeFailures("reset", MAIL)) - attempt.own < s.CODE_ATTEMPTS
        );
      }),
    );
    expect(passed.filter(Boolean).length).toBeLessThanOrEqual(s.CODE_ATTEMPTS);
    expect(await s.codeFailures("reset", MAIL)).toBe(30);
  });

  test("it is settled as what it was, or taken back", async () => {
    const good = await open();
    await good.settle("reset_success", "user-1");
    expect(h.rows("auth_events")).toHaveLength(1);
    expect(h.rows("auth_events")[0]).toMatchObject({
      outcome: "reset_success",
      user_id: "user-1",
    });
    await (await open()).release();
    expect(h.rows("auth_events")).toHaveLength(1);
  });

  test("a trail that cannot be written lets it go on, uncounted", async () => {
    h.state.fail = (table, kind) =>
      table === "auth_events" && kind === "insert";
    expect((await open()).own).toBe(0);
  });
});

describe("the lock", () => {
  test("stands for thirty minutes and no longer", async () => {
    await s.createLock(MAIL, 5);
    const lock = h.rows("account_locks")[0]!;
    const minutes =
      (Date.parse(lock.expires_at as string) - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(29);
    expect(minutes).toBeLessThanOrEqual(30);
    expect(await s.activeLock(MAIL)).not.toBeNull();
    lock.expires_at = new Date(Date.now() - 1000).toISOString();
    expect(await s.activeLock(MAIL)).toBeNull();
    expect(h.rows("account_locks")).toEqual([]);
  });

  test("a second lock replaces the first: the old link dies", async () => {
    await s.createLock(MAIL, 5);
    h.rows("account_locks")[0]!.unlock_token = "old";
    await s.createLock(MAIL, 6);
    expect(h.rows("account_locks")).toHaveLength(1);
    expect(await s.consumeUnlockToken("old")).toEqual({ status: "invalid" });
  });
});
