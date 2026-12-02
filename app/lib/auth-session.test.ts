import {
  afterAll,
  beforeEach,
  describe,
  expect,
  mock,
  setSystemTime,
  test,
} from "bun:test";

/**
 * The server's half of the session, run for real with the Auth server's client
 * replaced by a script (`createAuthClient`): no GoTrue is involved, so what is
 * pinned here is OUR rules (which cookies, with which flags, what counts as a
 * dead session and what as an outage, how concurrent refreshes share one
 * exchange), not the Auth server's behaviour.
 */

type RefreshAnswer = {
  data: {
    session: {
      access_token: string;
      refresh_token: string;
      user: { id: string; email: string | null };
    } | null;
  } | null;
  error: {
    status?: number;
    code?: string;
    name?: string;
    message?: string;
  } | null;
};

let refreshCalls: string[] = [];
let refreshAnswer: () => Promise<RefreshAnswer> = async () => {
  throw new Error("no refresh expected");
};

const realPublic = { ...(await import("@/lib/auth-client")) };
mock.module("@/lib/auth-client", () => ({
  ...realPublic,
  createAuthClient: () => ({
    refreshSession: async ({ refresh_token }: { refresh_token: string }) => {
      refreshCalls.push(refresh_token);
      return refreshAnswer();
    },
  }),
}));

afterAll(() => {
  mock.module("@/lib/auth-client", () => realPublic);
  setSystemTime();
});

const {
  REFRESH_COOKIE_MAX_AGE_SECONDS,
  REFRESH_DEADLINE_MS,
  REFRESH_SHARE_MS,
  REFRESH_SLOW_SKIP_MS,
  REFRESH_UNDELIVERED_KEEP_MS,
  accessCookieOptions,
  applySessionChange,
  classifyAuthError,
  classifyRefreshError,
  isSessionGone,
  clearLegacyCookies,
  clearSessionCookies,
  isSessionChange,
  planSessionUpdate,
  refreshCookieOptions,
  refreshSessionOnce,
  resetRefreshShare,
  withTimeout,
  writeSessionCookies,
} = await import("@/lib/auth-session");
const {
  ACCESS_TOKEN_COOKIE,
  LEGACY_ACCESS_TOKEN_COOKIE,
  LEGACY_REFRESH_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
} = await import("@/lib/session-cookies");

function jwt(exp: number): string {
  const b64 = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${b64({ alg: "HS256" })}.${b64({ exp })}.sig`;
}
const nowS = () => Math.floor(Date.now() / 1000);

type Set = { name: string; value: string; options?: Record<string, unknown> };
function jar() {
  const sets: Set[] = [];
  return {
    sets,
    set(name: string, value: string, options?: Record<string, unknown>) {
      sets.push({ name, value, options });
    },
  };
}
const reader = (cookies: Record<string, string>) => (name: string) =>
  cookies[name];

const okAnswer = (access: string, refresh: string): RefreshAnswer => ({
  data: {
    session: {
      access_token: access,
      refresh_token: refresh,
      user: { id: "u1", email: "ana@example.com" },
    },
  },
  error: null,
});

beforeEach(() => {
  refreshCalls = [];
  refreshAnswer = async () => {
    throw new Error("no refresh expected");
  };
  resetRefreshShare();
});

describe("cookie flags", () => {
  test("the access cookie is readable by scripts and dies with the token", () => {
    const exp = nowS() + 3600;
    const options = accessCookieOptions(jwt(exp));
    expect(options.httpOnly).toBe(false);
    expect(options.path).toBe("/");
    expect(options.sameSite).toBe("lax");
    expect(options.expires?.getTime()).toBe(exp * 1000);
  });

  test("the refresh cookie is httpOnly, with an explicit max age", () => {
    const options = refreshCookieOptions();
    expect(options.httpOnly).toBe(true);
    expect(options.path).toBe("/");
    expect(options.sameSite).toBe("lax");
    expect(options.maxAge).toBe(REFRESH_COOKIE_MAX_AGE_SECONDS);
    expect(REFRESH_COOKIE_MAX_AGE_SECONDS).toBe(7 * 24 * 3600);
  });

  test("secure only in production", () => {
    const saved = process.env.NODE_ENV;
    try {
      (process.env as Record<string, string>).NODE_ENV = "production";
      expect(refreshCookieOptions().secure).toBe(true);
      (process.env as Record<string, string>).NODE_ENV = "development";
      expect(refreshCookieOptions().secure).toBe(false);
    } finally {
      (process.env as Record<string, string>).NODE_ENV = saved ?? "test";
    }
  });

  test("writing a session sets both cookies and deletes the legacy ones it was told are there", () => {
    const j = jar();
    writeSessionCookies(
      j,
      { accessToken: jwt(nowS() + 60), refreshToken: "r1" },
      (name) => name === LEGACY_REFRESH_TOKEN_COOKIE,
    );
    expect(j.sets.map((s) => s.name)).toEqual([
      ACCESS_TOKEN_COOKIE,
      REFRESH_TOKEN_COOKIE,
      LEGACY_REFRESH_TOKEN_COOKIE,
    ]);
    const legacy = j.sets[2];
    expect(legacy.value).toBe("");
    expect(legacy.options?.maxAge).toBe(0);
  });

  test("without a `present` check, clearing the legacy cookies deletes both", () => {
    const j = jar();
    clearLegacyCookies(j);
    expect(j.sets.map((s) => s.name)).toEqual([
      LEGACY_ACCESS_TOKEN_COOKIE,
      LEGACY_REFRESH_TOKEN_COOKIE,
    ]);
  });

  test("clearing a session deletes the two cookies with the same path", () => {
    const j = jar();
    clearSessionCookies(j, () => false);
    expect(j.sets.map((s) => [s.name, s.value, s.options?.path])).toEqual([
      [ACCESS_TOKEN_COOKIE, "", "/"],
      [REFRESH_TOKEN_COOKIE, "", "/"],
    ]);
  });
});

describe("classifyAuthError", () => {
  const cases: [Parameters<typeof classifyAuthError>[0], string][] = [
    [{ status: 400, code: "invalid_credentials" }, "invalid_credentials"],
    [
      { status: 400, message: "Invalid login credentials" },
      "invalid_credentials",
    ],
    [{ status: 400, code: "email_not_confirmed" }, "unconfirmed"],
    [{ status: 422, code: "email_exists" }, "exists"],
    [{ status: 422, code: "user_already_exists" }, "exists"],
    [{ status: 429, code: "over_request_rate_limit" }, "rate_limited"],
    [{ status: 429 }, "rate_limited"],
    [{ name: "AuthRetryableFetchError", status: 0 }, "transient"],
    [{ status: 503 }, "transient"],
    [{ status: 500, code: "unexpected_failure" }, "transient"],
    [{ status: 400, code: "refresh_token_not_found" }, "rejected"],
    [{ status: 400, code: "refresh_token_already_used" }, "rejected"],
    [{ status: 403, code: "otp_expired" }, "rejected"],
    [{ status: 401, code: "bad_jwt" }, "rejected"],
    [{ status: 403, code: "not_admin" }, "rejected"],
    // What a gateway says (no GoTrue code): the person was not judged.
    [{ status: 403, message: "You cannot consume this service" }, "transient"],
    [{ status: 401, message: "No API key found in request" }, "transient"],
    [
      { status: 401, message: "Invalid authentication credentials" },
      "transient",
    ],
    [{ status: 404 }, "transient"],
    // Without a code a 400 or a 422 is still the server's own refusal.
    [{ status: 400, message: "Invalid or expired code" }, "rejected"],
    [{ status: 422 }, "rejected"],
    [{ status: 418 }, "other"],
    [null, "other"],
    ["boom", "other"],
  ];
  for (const [error, expected] of cases) {
    test(`${JSON.stringify(error)} is ${expected}`, () => {
      expect(classifyAuthError(error)).toBe(expected as never);
    });
  }
});

describe("isSessionGone", () => {
  test("the session behind a token being already gone, as supabase-js reports it", () => {
    expect(
      isSessionGone({
        name: "AuthSessionMissingError",
        status: 400,
        message: "Auth session missing!",
      }),
    ).toBe(true);
    expect(isSessionGone({ status: 403, code: "session_not_found" })).toBe(
      true,
    );
  });

  test("any other failure, and anything that is not an error, is not", () => {
    for (const error of [
      { status: 500 },
      { status: 403, code: "bad_jwt" },
      { status: 400, code: "refresh_token_not_found" },
      { name: "AuthRetryableFetchError", status: 0 },
      null,
      undefined,
      "boom",
    ]) {
      expect(isSessionGone(error)).toBe(false);
    }
  });
});

describe("withTimeout", () => {
  test("gives the work's answer when it is in time and the fallback when it is not", async () => {
    expect(await withTimeout(Promise.resolve(1), 50, () => 2)).toBe(1);
    expect(await withTimeout(new Promise<number>(() => {}), 5, () => 2)).toBe(
      2,
    );
  });

  test("a fallback that throws rejects instead of crashing the process", async () => {
    await expect(
      withTimeout(new Promise<number>(() => {}), 5, () => {
        throw new Error("late");
      }),
    ).rejects.toThrow("late");
  });
});

describe("refreshSessionOnce", () => {
  test("a good answer is a new pair and the user", async () => {
    refreshAnswer = async () => okAnswer("a2", "r2");
    expect(await refreshSessionOnce("r1")).toEqual({
      ok: true,
      accessToken: "a2",
      refreshToken: "r2",
      user: { id: "u1", email: "ana@example.com" },
    });
    expect(refreshCalls).toEqual(["r1"]);
  });

  test("concurrent calls with the same token share ONE exchange and the same pair", async () => {
    let release: () => void = () => {};
    refreshAnswer = () =>
      new Promise((resolve) => {
        release = () => resolve(okAnswer("a2", "r2"));
      });
    const first = refreshSessionOnce("r1");
    const second = refreshSessionOnce("r1");
    release();
    expect(await first).toEqual(await second);
    expect(refreshCalls).toEqual(["r1"]);
  });

  test("a call just after a success still gets the same pair, a late one exchanges again", async () => {
    let n = 0;
    refreshAnswer = async () => okAnswer(`a${(n += 1)}`, `r${n}`);
    const t0 = 1_000_000;
    const first = await refreshSessionOnce("r0", t0);
    const soon = await refreshSessionOnce("r0", t0 + REFRESH_SHARE_MS - 1);
    expect(soon).toEqual(first);
    expect(refreshCalls).toHaveLength(1);
    await refreshSessionOnce("r0", t0 + REFRESH_SHARE_MS + 1);
    expect(refreshCalls).toHaveLength(2);
  });

  test("a refused token is `rejected`; the same call twice asks once", async () => {
    refreshAnswer = async () => ({
      data: { session: null },
      error: { status: 400, code: "refresh_token_not_found" },
    });
    expect(await refreshSessionOnce("dead")).toEqual({
      ok: false,
      reason: "rejected",
    });
    await refreshSessionOnce("dead");
    expect(refreshCalls).toHaveLength(1);
  });

  test("an outage is `transient` and is NOT remembered: the next call asks again", async () => {
    refreshAnswer = async () => ({
      data: { session: null },
      error: { name: "AuthRetryableFetchError", status: 0 },
    });
    expect(await refreshSessionOnce("r1")).toEqual({
      ok: false,
      reason: "transient",
    });
    await Promise.resolve();
    refreshAnswer = async () => okAnswer("a2", "r2");
    expect((await refreshSessionOnce("r1")).ok).toBe(true);
    expect(refreshCalls).toHaveLength(2);
  });

  test("an exception of the client is `transient`, never thrown", async () => {
    refreshAnswer = async () => {
      throw new Error("socket hang up");
    };
    const error = console.error;
    console.error = () => {};
    try {
      expect(await refreshSessionOnce("r1")).toEqual({
        ok: false,
        reason: "transient",
      });
    } finally {
      console.error = error;
    }
  });

  test("an answer with no session and no error says nothing about the token: `transient`", async () => {
    refreshAnswer = async () => ({ data: { session: null }, error: null });
    expect(await refreshSessionOnce("r1")).toEqual({
      ok: false,
      reason: "transient",
    });
  });
});

describe("classifyRefreshError", () => {
  const cases: [Parameters<typeof classifyRefreshError>[0], string][] = [
    // GoTrue's own words: the session is over.
    [{ status: 400, code: "refresh_token_not_found" }, "rejected"],
    [{ status: 400, code: "refresh_token_already_used" }, "rejected"],
    [{ status: 404, code: "session_not_found" }, "rejected"],
    [{ status: 401, code: "session_expired" }, "rejected"],
    [{ status: 403, code: "user_banned" }, "rejected"],
    [{ status: 403, code: "user_not_found" }, "rejected"],
    [
      {
        status: 400,
        message: "Invalid Refresh Token: Refresh Token Not Found",
      },
      "rejected",
    ],
    // A gateway's, a network's, a server's: NOT the session ending.
    [{ status: 401 }, "transient"],
    [
      { status: 401, message: "Invalid authentication credentials" },
      "transient",
    ],
    [{ status: 403 }, "transient"],
    [
      { status: 404, message: "no Route matched with those values" },
      "transient",
    ],
    [{ status: 422 }, "transient"],
    [{ status: 400, message: "Bad Request" }, "transient"],
    [{ status: 400, code: "validation_failed" }, "transient"],
    // What a real GoTrue (2.186) answers to a refresh token that is not shaped
    // like one: the cookie is damaged and can never work.
    [
      {
        status: 400,
        code: "validation_failed",
        message: "Refresh token is not valid",
      },
      "rejected",
    ],
    [
      {
        status: 400,
        code: "validation_failed",
        message: "Unable to validate email address: invalid format",
      },
      "transient",
    ],
    [
      {
        status: 422,
        code: "validation_failed",
        message: "Refresh token is not valid",
      },
      "transient",
    ],
    [{ status: 429, code: "over_request_rate_limit" }, "transient"],
    [{ status: 502 }, "transient"],
    [{ name: "AuthRetryableFetchError", status: 0 }, "transient"],
    [{ name: "AuthUnknownError", message: "<html>" }, "transient"],
    [{ status: 401, code: "bad_jwt" }, "transient"],
    [null, "transient"],
    ["boom", "transient"],
  ];
  for (const [error, expected] of cases) {
    test(`${JSON.stringify(error)} is ${expected}`, () => {
      expect(classifyRefreshError(error)).toBe(expected as never);
    });
  }

  test("through refreshSessionOnce: a Kong-shaped 401 and 404 leave the session alone", async () => {
    for (const status of [401, 404]) {
      resetRefreshShare();
      refreshAnswer = async () => ({
        data: { session: null },
        error: { status, message: "gateway" },
      });
      expect(await refreshSessionOnce("r1")).toEqual({
        ok: false,
        reason: "transient",
      });
    }
  });
});

describe("a slow exchange is never thrown away", () => {
  // A request's wait is bounded; the exchange is not. A short deadline here
  // stands for REFRESH_DEADLINE_MS.
  const SHORT = 15;
  const gate = () => {
    let release: (answer: RefreshAnswer) => void = () => {};
    const promise = new Promise<RefreshAnswer>((resolve) => {
      release = resolve;
    });
    return { promise, release };
  };
  const settle = async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  };

  test("a request that stops waiting leaves the exchange running; the next request with the OLD token gets its pair, not a second exchange", async () => {
    const slow = gate();
    refreshAnswer = () => slow.promise;
    const t0 = 5_000_000;

    // The Auth server takes longer than the request's deadline.
    expect(await refreshSessionOnce("r1", t0, SHORT)).toEqual({
      ok: false,
      reason: "transient",
    });

    // The exchange lands late. Nobody was given its answer.
    slow.release(okAnswer("a2", "r2"));
    await settle();

    // The browser still holds r1. The next request, far past the usual share
    // window, gets the pair the server already issued.
    const later = t0 + REFRESH_SHARE_MS * 3;
    expect(await refreshSessionOnce("r1", later, SHORT)).toMatchObject({
      ok: true,
      accessToken: "a2",
      refreshToken: "r2",
    });
    expect(refreshCalls).toEqual(["r1"]);

    // And a parallel request just after it gets the same pair (the window
    // counts from the hand-over).
    expect(await refreshSessionOnce("r1", later + 1000, SHORT)).toMatchObject({
      ok: true,
      refreshToken: "r2",
    });
    expect(refreshCalls).toHaveLength(1);
  });

  test("a delivered pair is shared only for the usual window; an undelivered one is kept longer", async () => {
    refreshAnswer = async () => okAnswer("a2", "r2");
    const t0 = 7_000_000;
    await refreshSessionOnce("r1", t0, SHORT);
    refreshAnswer = async () => okAnswer("a3", "r3");
    await refreshSessionOnce("r1", t0 + REFRESH_SHARE_MS + 1, SHORT);
    expect(refreshCalls).toEqual(["r1", "r1"]);
    expect(REFRESH_UNDELIVERED_KEEP_MS).toBeGreaterThan(REFRESH_SHARE_MS);
  });

  test("an undelivered pair is dropped after its own limit", async () => {
    const slow = gate();
    refreshAnswer = () => slow.promise;
    const t0 = 8_000_000;
    await refreshSessionOnce("r1", t0, SHORT);
    slow.release(okAnswer("a2", "r2"));
    await settle();
    refreshAnswer = async () => okAnswer("a3", "r3");
    const result = await refreshSessionOnce(
      "r1",
      t0 + REFRESH_UNDELIVERED_KEEP_MS + 1,
      SHORT,
    );
    expect(result).toMatchObject({ ok: true, accessToken: "a3" });
    expect(refreshCalls).toEqual(["r1", "r1"]);
  });

  test("while one exchange is slow, later requests do not each wait the deadline", async () => {
    const slow = gate();
    refreshAnswer = () => slow.promise;
    const t0 = 9_000_000;
    await refreshSessionOnce("r1", t0, SHORT); // gives up: marks it slow
    const before = performance.now();
    // A long deadline that must NOT be waited for.
    const quick = await refreshSessionOnce(
      "r1",
      t0 + REFRESH_SLOW_SKIP_MS - 1,
      60_000,
    );
    expect(performance.now() - before).toBeLessThan(1000);
    expect(quick).toEqual({ ok: false, reason: "transient" });
    expect(refreshCalls).toEqual(["r1"]);

    // After the skip window a request waits again, and may get the answer.
    slow.release(okAnswer("a2", "r2"));
    expect(
      await refreshSessionOnce("r1", t0 + REFRESH_SLOW_SKIP_MS + 1, SHORT),
    ).toMatchObject({ ok: true, accessToken: "a2" });
    expect(refreshCalls).toHaveLength(1);
  });

  test("the request's deadline is a bound on its wait: the default is a few seconds", () => {
    expect(REFRESH_DEADLINE_MS).toBeLessThanOrEqual(5000);
  });
});

describe("planSessionUpdate", () => {
  test("a fresh access token changes nothing and asks nobody", async () => {
    const plan = await planSessionUpdate(
      reader({
        [ACCESS_TOKEN_COOKIE]: jwt(nowS() + 3600),
        [REFRESH_TOKEN_COOKIE]: "r1",
      }),
    );
    expect(isSessionChange(plan)).toBe(false);
    expect(refreshCalls).toEqual([]);
  });

  test("no cookies at all: nothing", async () => {
    const plan = await planSessionUpdate(reader({}));
    expect(isSessionChange(plan)).toBe(false);
  });

  test("an expiring access token is renewed with the refresh cookie", async () => {
    refreshAnswer = async () => okAnswer("a2", "r2");
    const plan = await planSessionUpdate(
      reader({
        [ACCESS_TOKEN_COOKIE]: jwt(nowS() + 10),
        [REFRESH_TOKEN_COOKIE]: "r1",
      }),
    );
    expect(plan.tokens).toEqual({ accessToken: "a2", refreshToken: "r2" });
    expect(plan.clearSession).toBe(false);
  });

  test("a MISSING access cookie (it vanishes at expiry) with a refresh cookie is the common case", async () => {
    refreshAnswer = async () => okAnswer("a2", "r2");
    const plan = await planSessionUpdate(
      reader({ [REFRESH_TOKEN_COOKIE]: "r1" }),
    );
    expect(plan.tokens?.accessToken).toBe("a2");
  });

  test("an access token whose expiry cannot be read is exchanged, as the old SDK did", async () => {
    refreshAnswer = async () => okAnswer("a2", "r2");
    const plan = await planSessionUpdate(
      reader({
        [ACCESS_TOKEN_COOKIE]: "not-a-jwt",
        [REFRESH_TOKEN_COOKIE]: "r1",
      }),
    );
    expect(plan.tokens?.accessToken).toBe("a2");
  });

  test("a refused refresh token ends the session: both cookies go", async () => {
    refreshAnswer = async () => ({
      data: { session: null },
      error: { status: 400, code: "refresh_token_already_used" },
    });
    const plan = await planSessionUpdate(
      reader({ [REFRESH_TOKEN_COOKIE]: "r-old" }),
    );
    expect(plan.clearSession).toBe(true);
    expect(plan.tokens).toBeNull();
  });

  test("an outage changes NOTHING: a blip of the server does not sign everybody out", async () => {
    refreshAnswer = async () => ({
      data: { session: null },
      error: { name: "AuthRetryableFetchError", status: 503 },
    });
    const plan = await planSessionUpdate(
      reader({
        [ACCESS_TOKEN_COOKIE]: jwt(nowS() - 5),
        [REFRESH_TOKEN_COOKIE]: "r1",
      }),
    );
    expect(isSessionChange(plan)).toBe(false);
  });

  test("an access token with no refresh token cannot be renewed, so it goes", async () => {
    const plan = await planSessionUpdate(
      reader({ [ACCESS_TOKEN_COOKIE]: jwt(nowS() - 5) }),
    );
    expect(plan.clearSession).toBe(true);
    expect(refreshCalls).toEqual([]);
  });

  test("the old backend's cookies are deleted whenever they are seen, and only those", async () => {
    const plan = await planSessionUpdate(
      reader({
        [LEGACY_ACCESS_TOKEN_COOKIE]: "old",
        [ACCESS_TOKEN_COOKIE]: jwt(nowS() + 3600),
      }),
    );
    expect(plan.legacy).toEqual([LEGACY_ACCESS_TOKEN_COOKIE]);
    const j = jar();
    applySessionChange(j, plan);
    expect(j.sets.map((s) => s.name)).toEqual([LEGACY_ACCESS_TOKEN_COOKIE]);
  });

  test("applying a renewal writes both cookies with their flags", async () => {
    const access = jwt(nowS() + 3600);
    refreshAnswer = async () => okAnswer(access, "r2");
    const plan = await planSessionUpdate(
      reader({ [REFRESH_TOKEN_COOKIE]: "r1" }),
    );
    const j = jar();
    applySessionChange(j, plan);
    expect(j.sets).toHaveLength(2);
    expect(j.sets[0]).toMatchObject({
      name: ACCESS_TOKEN_COOKIE,
      value: access,
    });
    expect(j.sets[0].options?.httpOnly).toBe(false);
    expect(j.sets[1]).toMatchObject({
      name: REFRESH_TOKEN_COOKIE,
      value: "r2",
    });
    expect(j.sets[1].options?.httpOnly).toBe(true);
  });
});
