import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";

/**
 * `authenticate`, run for real with Supabase Auth's `getUser` and the profiles
 * table replaced. What is under test is the two addresses it answers with:
 * `email`, which prefers the profile's and is what every caller has always
 * read, and `verifiedEmail`, which is the auth session's (auth.users') and
 * nothing else. A user can rewrite her own `profiles.email`, so anything that
 * decides WHOSE record to touch must read the second.
 *
 * The modules are put back afterwards: `mock.module` is process-wide.
 */

type GetUserAnswer = {
  data: { user: { id?: string; email?: string | null } | null };
  error: { status?: number; code?: string; name?: string } | null;
};

let sessionUser: { id?: string; email?: string | null } | null = null;
let sessionError: GetUserAnswer["error"] = null;
let getUser: (token: string) => Promise<GetUserAnswer> = async () => ({
  data: { user: sessionUser },
  error: sessionError,
});
let profile: { role: string | null; email: string | null } | null = null;
const asked: string[] = [];
/** The access cookie of the request the action runs in, or "not in a request". */
let requestCookie: string | null | "outside" = "outside";

const real = {
  headers: { ...(await import("next/headers")) },
  admin: { ...(await import("@/lib/insforge-admin")) },
  public: { ...(await import("@/lib/auth-client")) },
};

let authenticate: typeof import("@/lib/auth-guard").authenticate;
let requireApiRole: typeof import("@/lib/auth-guard").requireApiRole;

beforeAll(async () => {
  mock.module("next/headers", () => ({
    ...real.headers,
    cookies: async () => {
      if (requestCookie === "outside") {
        throw new Error("cookies was called outside a request scope");
      }
      return {
        get: (name: string) =>
          name === "essentia_access_token" && requestCookie !== null
            ? { name, value: requestCookie }
            : undefined,
      };
    },
  }));
  mock.module("@/lib/auth-client", () => ({
    ...real.public,
    createAuthClient: () => ({
      getUser: (token: string) => {
        asked.push(token);
        return getUser(token);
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
              single: () => Promise.resolve({ data: profile, error: null }),
            }),
          }),
        }),
      },
    }),
  }));
  ({ authenticate, requireApiRole } = await import("@/lib/auth-guard"));
});

afterAll(() => {
  mock.module("next/headers", () => real.headers);
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/lib/auth-client", () => real.public);
});

// The guard caches by token for 30 s: a token of its own for every test.
let n = 0;
const token = () => `token-${(n += 1)}`;

beforeEach(() => {
  sessionUser = { id: "u1", email: "Ana@Example.com " };
  sessionError = null;
  getUser = async () => ({ data: { user: sessionUser }, error: sessionError });
  profile = { role: "client", email: "ana@example.com" };
  asked.length = 0;
  requestCookie = "outside";
});

describe("authenticate: the two addresses", () => {
  test("verifiedEmail is the auth session's address, trimmed and lowercased", async () => {
    const context = await authenticate(token());
    expect(context.verifiedEmail).toBe("ana@example.com");
    expect(context).toMatchObject({ userId: "u1", role: "client" });
  });

  test("a profile whose address was rewritten changes `email`, never `verifiedEmail`", async () => {
    profile = { role: "client", email: "victim@example.com" };
    const context = await authenticate(token());
    // What every other caller has always read, untouched.
    expect(context.email).toBe("victim@example.com");
    expect(context.verifiedEmail).toBe("ana@example.com");
  });

  test("`email` still falls back to the session's when the profile has none, as it always did", async () => {
    profile = { role: "client", email: null };
    const context = await authenticate(token());
    expect(context.email).toBe("Ana@Example.com ");
    expect(context.verifiedEmail).toBe("ana@example.com");
  });

  test("a session with no address has no verified address, whatever the profile says", async () => {
    for (const email of [null, undefined, "", "   "]) {
      sessionUser = { id: "u1", email };
      const context = await authenticate(token());
      expect(context.verifiedEmail).toBeNull();
      expect(context.email).toBe("ana@example.com");
    }
  });

  test("the cached answer carries it too", async () => {
    const same = token();
    await authenticate(same);
    sessionUser = { id: "u1", email: "other@example.com" };
    expect((await authenticate(same)).verifiedEmail).toBe("ana@example.com");
  });

  test("no token, a refused session or no profile still throw, as before", async () => {
    await expect(authenticate(null)).rejects.toThrow("Authentication required");
    sessionError = { status: 401, code: "bad_jwt" };
    sessionUser = null;
    await expect(authenticate(token())).rejects.toThrow(
      "Invalid or expired session",
    );
    sessionError = null;
    sessionUser = { id: "u1", email: "ana@example.com" };
    profile = null;
    await expect(authenticate(token())).rejects.toThrow(
      "No profile associated with this account",
    );
  });

  test("the token is checked with the Auth server, as given", async () => {
    const t = token();
    await authenticate(t);
    expect(asked).toEqual([t]);
  });

  test("a user with no id is a refused session", async () => {
    sessionUser = { email: "ana@example.com" };
    await expect(authenticate(token())).rejects.toThrow(
      "Invalid or expired session",
    );
  });

  test("an Auth server that cannot be reached is 401, and not 'invalid' (the caller may be fine)", async () => {
    sessionUser = null;
    sessionError = { name: "AuthRetryableFetchError", status: 0 };
    const failure = await authenticate(token()).catch((e) => e);
    expect(failure).toMatchObject({
      message: "Could not verify session",
      status: 401,
    });
    getUser = async () => {
      throw new Error("socket hang up");
    };
    expect(await authenticate(token()).catch((e) => e)).toMatchObject({
      message: "Could not verify session",
      status: 401,
    });
  });

  test("a refused answer is never cached: the next call asks again", async () => {
    const t = token();
    sessionUser = null;
    sessionError = { status: 401, code: "bad_jwt" };
    await expect(authenticate(t)).rejects.toThrow();
    sessionUser = { id: "u1", email: "ana@example.com" };
    sessionError = null;
    expect((await authenticate(t)).userId).toBe("u1");
  });
});

describe("authenticate with no token: the request's own access cookie", () => {
  // `proxy.ts` has already exchanged the refresh cookie for this request when
  // the access cookie was gone (it vanishes with the token), so `cookies()`
  // here holds the renewed one.
  test("a null, undefined or empty token falls back to the access cookie of the request", async () => {
    for (const missing of [null, undefined, ""]) {
      const fresh = token();
      requestCookie = fresh;
      asked.length = 0;
      const context = await authenticate(missing);
      expect(context.userId).toBe("u1");
      expect(asked).toEqual([fresh]);
    }
  });

  test("the cookie is judged by the Auth server like any token: a refused one is still 401", async () => {
    requestCookie = token();
    sessionUser = null;
    sessionError = { status: 401, code: "bad_jwt" };
    await expect(authenticate(null)).rejects.toMatchObject({
      status: 401,
      message: "Invalid or expired session",
    });
  });

  test("no token and no cookie (a visitor, or a session that is really over) never succeeds", async () => {
    requestCookie = null;
    await expect(authenticate(null)).rejects.toMatchObject({
      status: 401,
      message: "Authentication required",
    });
    expect(asked).toEqual([]);
    requestCookie = "";
    await expect(authenticate("")).rejects.toThrow("Authentication required");
    expect(asked).toEqual([]);
  });

  test("outside a request (no cookie store) it is just 'authentication required'", async () => {
    requestCookie = "outside";
    await expect(authenticate(null)).rejects.toThrow("Authentication required");
  });

  test("a token that expired before it was sent is replaced by the renewed cookie of the request", async () => {
    const jwt = (exp: number) => {
      const b64 = (value: unknown) =>
        Buffer.from(JSON.stringify(value)).toString("base64url");
      return `${b64({ alg: "HS256" })}.${b64({ exp, n: (n += 1) })}.sig`;
    };
    const nowS = Math.floor(Date.now() / 1000);
    const expired = jwt(nowS - 3600);
    const renewed = jwt(nowS + 3600);
    requestCookie = renewed;
    expect((await authenticate(expired)).userId).toBe("u1");
    expect(asked).toEqual([renewed]);

    // With no cookie to replace it, the argument is what is asked (and the
    // Auth server refuses it).
    asked.length = 0;
    requestCookie = null;
    sessionUser = null;
    sessionError = { status: 401, code: "bad_jwt" };
    await expect(authenticate(jwt(nowS - 10))).rejects.toMatchObject({
      status: 401,
    });
    expect(asked).toHaveLength(1);
  });

  test("a token that has not expired is used as given even when the cookie differs", async () => {
    const t = token();
    requestCookie = token();
    await authenticate(t);
    expect(asked).toEqual([t]);
  });

  test("an explicit token wins over the cookie", async () => {
    const explicit = token();
    requestCookie = token();
    await authenticate(explicit);
    expect(asked).toEqual([explicit]);
  });

  test("a Route Handler still needs the Authorization header: the cookie is not enough", async () => {
    requestCookie = token();
    const bare = new Request("https://example.test/api/blog/upload", {
      method: "POST",
    });
    await expect(requireApiRole(bare)).rejects.toMatchObject({ status: 401 });
    expect(asked).toEqual([]);

    const t = token();
    const withHeader = new Request("https://example.test/api/blog/upload", {
      method: "POST",
      headers: { authorization: `Bearer ${t}` },
    });
    profile = { role: "admin", email: "a@x.com" };
    expect((await requireApiRole(withHeader)).userId).toBe("u1");
    expect(asked).toEqual([t]);
  });
});
