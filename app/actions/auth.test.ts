import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

/**
 * The auth actions, run for real with everything outside them replaced:
 * Supabase Auth's client (`createAuthClient`, the admin API), the database,
 * the request's cookies and headers, the lock counters and the mailer. NO Auth
 * server is involved: what is pinned is OUR behaviour (which errors count
 * against an account, what the browser is told, which cookies are written,
 * what is never returned), not GoTrue's.
 */

// ---- scripted collaborators -------------------------------------------------

type AuthError = {
  status?: number;
  code?: string;
  message?: string;
  name?: string;
};
type Session = { access_token: string; refresh_token: string };

let signInAnswer: {
  data: { user: Record<string, unknown> | null; session: Session | null };
  error: AuthError | null;
};
let verifyAnswer: {
  data: { user: Record<string, unknown> | null; session: Session | null };
  error: AuthError | null;
};
let createUserAnswer: {
  data: { user: Record<string, unknown> | null };
  error: AuthError | null;
};
let updateUserAnswer: { error: AuthError | null };
let adminSignOutAnswer: { error: AuthError | null };
let getUserAnswer: {
  data: { user: Record<string, unknown> | null };
  error: AuthError | null;
};
let profileRow: Record<string, unknown> | null;
let profileUpsertAnswer: { error: AuthError | null };
/** When set, the n-th profile insert answers with the n-th one (the last repeats). */
let profileSequence: { error: AuthError | null }[] | null;
let profileThrows: boolean;
let deleteUserAnswer: { error: AuthError | null };
let refreshAnswer: {
  data: { session: (Session & { user: { id: string } }) | null };
  error: AuthError | null;
};
let eligibility: "unconfirmed" | "not_eligible" | "unavailable";

const calls = {
  signIn: [] as unknown[],
  verifyOtp: [] as unknown[],
  createUser: [] as unknown[],
  updateUser: [] as unknown[],
  adminSignOut: [] as unknown[],
  deleteUser: [] as string[],
  refresh: [] as string[],
  getUser: [] as string[],
  upsert: [] as unknown[],
  events: [] as { outcome: string; email: string }[],
  codes: [] as { flow: string; address: string }[],
  contacts: [] as unknown[],
  locks: [] as string[],
  cleared: [] as string[],
  assistants: [] as string[],
  profileSelects: [] as string[],
};

let failures = 0;
let lockActive: unknown = null;
let ipOver = false;
let codeFails = 0;
let account: Record<string, unknown> | null = null;

const cookieStore = new Map<string, { value: string; options?: unknown }>();
const store = {
  get: (name: string) =>
    cookieStore.has(name)
      ? { name, value: cookieStore.get(name)!.value }
      : undefined,
  has: (name: string) => cookieStore.has(name),
  set: (name: string, value: string, options?: unknown) => {
    if (value === "") cookieStore.delete(name);
    else cookieStore.set(name, { value, options });
  },
};
const sets: {
  name: string;
  value: string;
  options?: Record<string, unknown>;
}[] = [];
const recordingStore = {
  ...store,
  set: (name: string, value: string, options?: Record<string, unknown>) => {
    sets.push({ name, value, options });
    store.set(name, value, options);
  },
};

const real = {
  headers: { ...(await import("next/headers")) },
  public: { ...(await import("@/lib/auth-client")) },
  admin: { ...(await import("@/lib/insforge-admin")) },
  server: { ...(await import("@/lib/insforge-server")) },
  security: { ...(await import("@/lib/auth-security")) },
  notify: { ...(await import("@/lib/auth-security-notify")) },
  mail: { ...(await import("@/lib/auth-mail")) },
  unconfirmed: { ...(await import("@/lib/unconfirmed-account")) },
  contact: { ...(await import("@/lib/contacts/write-contact")) },
  oauth: { ...(await import("@/lib/oauth/server")) },
};

mock.module("next/headers", () => ({
  ...real.headers,
  cookies: async () => recordingStore,
  headers: async () =>
    new Headers({ "x-forwarded-for": "203.0.113.9", "user-agent": "test" }),
}));
mock.module("@/lib/auth-client", () => ({
  ...real.public,
  createAuthClient: () => ({
    signInWithPassword: async (input: unknown) => {
      calls.signIn.push(input);
      return signInAnswer;
    },
    verifyOtp: async (input: unknown) => {
      calls.verifyOtp.push(input);
      return verifyAnswer;
    },
    refreshSession: async ({ refresh_token }: { refresh_token: string }) => {
      calls.refresh.push(refresh_token);
      return refreshAnswer;
    },
  }),
}));
mock.module("@/lib/insforge-admin", () => ({
  ...real.admin,
  getAdminClient: () => ({
    auth: {
      admin: {
        createUser: async (input: unknown) => {
          calls.createUser.push(input);
          return createUserAnswer;
        },
        updateUserById: async (id: string, input: unknown) => {
          calls.updateUser.push({ id, input });
          return updateUserAnswer;
        },
        deleteUser: async (id: string) => {
          calls.deleteUser.push(id);
          return deleteUserAnswer;
        },
        signOut: async (token: string, scope: string) => {
          calls.adminSignOut.push({ token, scope });
          return adminSignOutAnswer;
        },
      },
    },
    database: {
      from: (table: string) => ({
        insert: async (rows: unknown) => {
          calls.upsert.push({ table, rows });
          if (profileThrows) throw new Error("connection reset");
          if (profileSequence) {
            const n = calls.upsert.length - 1;
            return profileSequence[Math.min(n, profileSequence.length - 1)];
          }
          return profileUpsertAnswer;
        },
        select: (columns: string) => {
          calls.profileSelects.push(`${table}:${columns}`);
          return {
            eq: () => ({
              maybeSingle: async () => ({ data: profileRow, error: null }),
            }),
          };
        },
      }),
    },
  }),
}));
mock.module("@/lib/insforge-server", () => ({
  ...real.server,
  createInsForgeServerClient: async () => ({
    accessToken: cookieStore.get("essentia_access_token")?.value ?? null,
    auth: {
      getUser: async (token: string) => {
        calls.getUser.push(token);
        return getUserAnswer;
      },
    },
    database: {
      from: (table: string) => ({
        select: (columns: string) => {
          calls.profileSelects.push(`${table}:${columns}`);
          return {
            eq: () => ({
              maybeSingle: async () => ({ data: profileRow, error: null }),
            }),
          };
        },
      }),
    },
  }),
}));
mock.module("@/lib/auth-security", () => ({
  ...real.security,
  accountFailures: async () => failures,
  activeLock: async () => lockActive,
  ipOverCeiling: async () => ipOver,
  wait: async () => {},
  recordAuthEvent: async (e: { outcome: string; email: string }) => {
    calls.events.push({ outcome: e.outcome, email: e.email });
  },
  openAttempt: async (e: { outcome: string; email: string }) => {
    const row = { outcome: e.outcome, email: e.email };
    calls.events.push(row);
    return {
      own: 0 as const,
      settle: async (outcome: string) => {
        row.outcome = outcome;
      },
      release: async () => {
        calls.events.splice(calls.events.indexOf(row), 1);
      },
    };
  },
  findAccount: async () => account,
  createLock: async (email: string) => {
    calls.locks.push(email);
    return { email, unlock_token: "tok", attempts: 5, expires_at: "" };
  },
  clearLock: async (email: string) => {
    calls.cleared.push(email);
  },
  codeFailures: async () => codeFails,
  codeRequests: async () => 0,
  codeRequestsFromIp: async () => 0,
  signupsFromIp: async () => 0,
}));
mock.module("@/lib/oauth/server", () => ({
  ...real.oauth,
  revokeAllConnections: async (id: string) => {
    calls.assistants.push(id);
  },
}));
mock.module("@/lib/auth-security-notify", () => ({
  ...real.notify,
  notifyAccountLocked: async () => {},
}));
mock.module("@/lib/auth-mail", () => ({
  ...real.mail,
  sendAccountCode: async (flow: string, address: string) => {
    calls.codes.push({ flow, address });
  },
  deliverAfterResponse: async (work: () => Promise<void>) => {
    await work();
  },
}));
mock.module("@/lib/unconfirmed-account", () => ({
  ...real.unconfirmed,
  findUnconfirmedAccount: async () =>
    eligibility === "unconfirmed"
      ? {
          status: "unconfirmed",
          account: {
            id: "u1",
            email: "ana@example.com",
            name: "Ana",
            locale: "es",
          },
        }
      : { status: eligibility },
}));
mock.module("@/lib/contacts/write-contact", () => ({
  ...real.contact,
  writeContact: async (...args: unknown[]) => {
    calls.contacts.push(args);
    return "contact-1";
  },
}));

afterAll(() => {
  mock.module("next/headers", () => real.headers);
  mock.module("@/lib/auth-client", () => real.public);
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/lib/insforge-server", () => real.server);
  mock.module("@/lib/auth-security", () => real.security);
  mock.module("@/lib/auth-security-notify", () => real.notify);
  mock.module("@/lib/auth-mail", () => real.mail);
  mock.module("@/lib/unconfirmed-account", () => real.unconfirmed);
  mock.module("@/lib/contacts/write-contact", () => real.contact);
  mock.module("@/lib/oauth/server", () => real.oauth);
});

const auth = await import("@/actions/auth");

const SESSION: Session = {
  access_token: "access-secret",
  refresh_token: "refresh-secret",
};
const USER = {
  id: "u1",
  email: "ana@example.com",
  user_metadata: { name: "Ana" },
  app_metadata: { provider: "email" },
  identities: [{ secret: "x" }],
};

/** No token of any kind may appear in what the browser is given. */
function expectNoSecrets(value: unknown) {
  const text = JSON.stringify(value);
  expect(text).not.toContain("access-secret");
  expect(text).not.toContain("refresh-secret");
  expect(text).not.toContain("app_metadata");
  expect(text).not.toContain("identities");
}

const quiet = console.error;
beforeEach(() => {
  console.error = () => {};
  for (const list of Object.values(calls)) list.length = 0;
  sets.length = 0;
  cookieStore.clear();
  failures = 0;
  lockActive = null;
  ipOver = false;
  codeFails = 0;
  account = null;
  profileRow = {
    role: "client",
    preferred_language: "es",
    full_name: "Ana Perez",
  };
  profileUpsertAnswer = { error: null };
  profileSequence = null;
  profileThrows = false;
  deleteUserAnswer = { error: null };
  refreshAnswer = {
    data: {
      session: {
        access_token: "renewed-access",
        refresh_token: "renewed-refresh",
        user: { id: "u1" },
      },
    },
    error: null,
  };
  eligibility = "unconfirmed";
  signInAnswer = { data: { user: USER, session: SESSION }, error: null };
  verifyAnswer = { data: { user: USER, session: SESSION }, error: null };
  createUserAnswer = { data: { user: USER }, error: null };
  updateUserAnswer = { error: null };
  adminSignOutAnswer = { error: null };
  getUserAnswer = { data: { user: USER }, error: null };
});
afterAll(() => {
  console.error = quiet;
});

// ---- sign in ---------------------------------------------------------------

describe("signInWithPassword", () => {
  test("a good sign-in writes both cookies, returns the role and only { id, email, name }", async () => {
    const result = await auth.signInWithPassword(
      "Ana@Example.com ",
      "hunter22",
    );
    expect(result.error).toBeNull();
    expect(result.role).toBe("client");
    expect(result.user).toEqual({
      id: "u1",
      email: "ana@example.com",
      name: "Ana",
    });
    expectNoSecrets(result);

    expect(cookieStore.get("essentia_access_token")?.value).toBe(
      "access-secret",
    );
    expect(cookieStore.get("essentia_refresh_token")?.value).toBe(
      "refresh-secret",
    );
    const refresh = sets.find((s) => s.name === "essentia_refresh_token");
    expect(refresh?.options?.httpOnly).toBe(true);
    const access = sets.find((s) => s.name === "essentia_access_token");
    expect(access?.options?.httpOnly).toBe(false);

    // The address is the trimmed, lowercased one: one account, one counter.
    expect(calls.signIn).toEqual([
      { email: "ana@example.com", password: "hunter22" },
    ]);
    expect(calls.events.map((e) => e.outcome)).toEqual(["success"]);
    expect(calls.cleared).toEqual(["ana@example.com"]);
  });

  test("the role is read with the id of the user who just signed in", async () => {
    await auth.signInWithPassword("ana@example.com", "hunter22");
    expect(calls.profileSelects).toEqual(["profiles:role, preferred_language"]);
  });

  test("a wrong password counts, and says how many tries are left", async () => {
    signInAnswer = {
      data: { user: null, session: null },
      error: { status: 400, code: "invalid_credentials" },
    };
    failures = 1;
    const result = await auth.signInWithPassword("ana@example.com", "nope");
    expect(result.error).toEqual({ code: "bad_credentials", remaining: 3 });
    expect(calls.events.map((e) => e.outcome)).toEqual(["unknown_email"]);
    expect(cookieStore.size).toBe(0);
  });

  test("the fifth failure locks the account and notifies the owner", async () => {
    signInAnswer = {
      data: { user: null, session: null },
      error: { status: 400, code: "invalid_credentials" },
    };
    failures = 4;
    account = { id: "u1", email: "ana@example.com", name: "Ana", locale: "es" };
    const result = await auth.signInWithPassword("ana@example.com", "nope");
    expect(result.error).toEqual({ code: "locked" });
    expect(calls.locks).toEqual(["ana@example.com"]);
    expect(calls.events.map((e) => e.outcome)).toEqual(["bad_password"]);
  });

  test("an unconfirmed account is `unverified` and does NOT spend an attempt", async () => {
    signInAnswer = {
      data: { user: null, session: null },
      error: { status: 400, code: "email_not_confirmed" },
    };
    const result = await auth.signInWithPassword("ana@example.com", "hunter22");
    expect(result.error).toEqual({ code: "unverified" });
    expect(calls.events).toEqual([]);
  });

  for (const [label, error] of [
    ["an outage", { name: "AuthRetryableFetchError", status: 0 }],
    ["a 503", { status: 503 }],
    [
      "the gateway's refusal (a code-less 403: the service key is not the one it knows)",
      { status: 403, message: "You cannot consume this service" },
    ],
    [
      "the Auth server's own rate limit",
      { status: 429, code: "over_request_rate_limit" },
    ],
    ["something unexpected", { status: 418 }],
  ] as const) {
    test(`${label} is a generic error and NEVER counts against the account`, async () => {
      signInAnswer = { data: { user: null, session: null }, error };
      failures = 4;
      const result = await auth.signInWithPassword(
        "ana@example.com",
        "hunter22",
      );
      expect(result.error).toEqual({ code: "generic" });
      expect(calls.events).toEqual([]);
      expect(calls.locks).toEqual([]);
      expect(cookieStore.size).toBe(0);
    });
  }

  test("a locked account or a busy connection is refused before the Auth server is asked", async () => {
    lockActive = { email: "ana@example.com" };
    expect(
      (await auth.signInWithPassword("ana@example.com", "x1234567")).error,
    ).toEqual({ code: "locked" });
    lockActive = null;
    ipOver = true;
    expect(
      (await auth.signInWithPassword("ana@example.com", "x1234567")).error,
    ).toEqual({ code: "ip_rate_limited" });
    expect(calls.signIn).toEqual([]);
  });

  test("a malformed address never reaches the Auth server", async () => {
    const result = await auth.signInWithPassword("not-an-address", "x");
    expect(result.error?.code).toBe("invalid");
    expect(calls.signIn).toEqual([]);
  });

  test("the old backend's cookies are deleted on sign-in", async () => {
    cookieStore.set("insforge_access_token", { value: "old" });
    cookieStore.set("insforge_refresh_token", { value: "older" });
    await auth.signInWithPassword("ana@example.com", "hunter22");
    expect(cookieStore.has("insforge_access_token")).toBe(false);
    expect(cookieStore.has("insforge_refresh_token")).toBe(false);
  });
});

// ---- sign up ---------------------------------------------------------------

describe("signUp", () => {
  test("creates a CONFIRMED account through the admin API, writes the profile, signs in", async () => {
    const result = await auth.signUp(
      "Ana@Example.com",
      "hunter22",
      " Ana Perez ",
      true,
    );
    expect(result.error).toBeNull();
    expect(result.requireEmailVerification).toBe(false);
    expect(result.user).toMatchObject({ id: "u1" });
    expectNoSecrets(result);

    expect(calls.createUser).toEqual([
      {
        email: "ana@example.com",
        password: "hunter22",
        email_confirm: true,
        user_metadata: { name: "Ana Perez", full_name: "Ana Perez" },
      },
    ]);
    expect(cookieStore.get("essentia_access_token")?.value).toBe(
      "access-secret",
    );
    expect(cookieStore.get("essentia_refresh_token")?.value).toBe(
      "refresh-secret",
    );
  });

  test("the profile is written by the SERVER, with a constant role, never by the browser", async () => {
    await auth.signUp("ana@example.com", "hunter22", "Ana Perez", true);
    expect(calls.upsert).toEqual([
      {
        table: "profiles",
        rows: [
          {
            id: "u1",
            role: "contact",
            full_name: "Ana Perez",
            email: "ana@example.com",
            newsletter_subscribed: true,
          },
        ],
      },
    ]);
  });

  test("an unticked newsletter box is not a no: the column is left out", async () => {
    await auth.signUp("ana@example.com", "hunter22", "Ana", false);
    const row = (calls.upsert[0] as { rows: Record<string, unknown>[] })
      .rows[0];
    expect("newsletter_subscribed" in row).toBe(false);
    expect(calls.contacts).toEqual([]);
  });

  test("a ticked newsletter box also lands on the contact, the public way", async () => {
    await auth.signUp("ana@example.com", "hunter22", "Ana Perez", true);
    expect(calls.contacts).toHaveLength(1);
    const [, input, path] = calls.contacts[0] as [
      unknown,
      Record<string, unknown>,
      string,
    ];
    expect(input).toMatchObject({
      email: "ana@example.com",
      firstName: "Ana",
      newsletter: true,
    });
    expect(path).toBe("public");
  });

  test("an address that already has an account is `email_taken` (the Auth server answers 422)", async () => {
    createUserAnswer = {
      data: { user: null },
      error: { status: 422, code: "email_exists" },
    };
    const result = await auth.signUp("ana@example.com", "hunter22", "Ana");
    expect(result.error).toEqual({ code: "email_taken" });
    expect(result.user).toBeNull();
    expect(calls.upsert).toEqual([]);
    expect(cookieStore.size).toBe(0);
  });

  test("any other failure is generic", async () => {
    createUserAnswer = { data: { user: null }, error: { status: 500 } };
    expect(
      (await auth.signUp("ana@example.com", "hunter22", "Ana")).error,
    ).toEqual({
      code: "generic",
    });
  });

  test("a profile that already exists (23505) is left alone and is no failure", async () => {
    profileUpsertAnswer = { error: { code: "23505" } };
    const result = await auth.signUp("ana@example.com", "hunter22", "Ana");
    expect(result.error).toBeNull();
  });

  test("a profile that could not be written FAILS the sign-up and the account is taken back: no orphan, never `ok` with no profile", async () => {
    profileUpsertAnswer = { error: { code: "42501" } };
    const result = await auth.signUp("ana@example.com", "hunter22", "Ana");
    expect(result).toEqual({
      user: null,
      requireEmailVerification: false,
      error: { code: "generic" },
    });
    // Tried twice, then the new account (and only it) was deleted.
    expect(calls.upsert).toHaveLength(2);
    expect(calls.deleteUser).toEqual(["u1"]);
    // Nobody was signed in and nothing was recorded as a sign-up.
    expect(calls.signIn).toEqual([]);
    expect(cookieStore.size).toBe(0);
    expect(calls.events).toEqual([]);
  });

  test("a blip of the database costs nothing: the profile is written on the second try", async () => {
    profileSequence = [{ error: { code: "57014" } }, { error: null }];
    const result = await auth.signUp("ana@example.com", "hunter22", "Ana");
    expect(result.error).toBeNull();
    expect(result.user).toMatchObject({ id: "u1" });
    expect(calls.upsert).toHaveLength(2);
    expect(calls.deleteUser).toEqual([]);
  });

  test("a second try that finds the profile already there (23505: the first landed after all) is a success", async () => {
    profileSequence = [
      { error: { code: "08006" } },
      { error: { code: "23505" } },
    ];
    const result = await auth.signUp("ana@example.com", "hunter22", "Ana");
    expect(result.error).toBeNull();
    expect(calls.deleteUser).toEqual([]);
  });

  test("a database that throws is the same as one that refuses", async () => {
    profileThrows = true;
    const result = await auth.signUp("ana@example.com", "hunter22", "Ana");
    expect(result.error).toEqual({ code: "generic" });
    expect(result.user).toBeNull();
    expect(calls.deleteUser).toEqual(["u1"]);
  });

  test("when the orphan cannot be removed either, the person is still told it failed", async () => {
    profileUpsertAnswer = { error: { code: "42501" } };
    deleteUserAnswer = { error: { status: 500 } };
    const result = await auth.signUp("ana@example.com", "hunter22", "Ana");
    expect(result.error).toEqual({ code: "generic" });
    expect(calls.deleteUser).toEqual(["u1"]);
  });

  test("an account that already exists is never deleted (the Auth server refused the creation)", async () => {
    createUserAnswer = {
      data: { user: null },
      error: { status: 422, code: "email_exists" },
    };
    await auth.signUp("ana@example.com", "hunter22", "Ana");
    expect(calls.deleteUser).toEqual([]);
  });

  test("an account that could not be signed in straight away still exists: the person is sent on", async () => {
    signInAnswer = {
      data: { user: null, session: null },
      error: { status: 503 },
    };
    const result = await auth.signUp("ana@example.com", "hunter22", "Ana");
    expect(result.error).toBeNull();
    expect(result.user).toMatchObject({ id: "u1" });
    expect(cookieStore.size).toBe(0);
  });

  test("a short password never reaches the Auth server", async () => {
    const result = await auth.signUp("ana@example.com", "short", "Ana");
    expect(result.error?.code).toBe("invalid");
    expect(calls.createUser).toEqual([]);
  });

  test("spends both budgets in the trail", async () => {
    await auth.signUp("ana@example.com", "hunter22", "Ana");
    expect(calls.events.map((e) => e.outcome)).toEqual([
      "signup_attempt",
      "verify_requested",
    ]);
  });
});

// ---- verify email ----------------------------------------------------------

describe("verifyEmail", () => {
  test("a good code signs in, with the code of a magic link and no token in the answer", async () => {
    const result = await auth.verifyEmail("ana@example.com", "123456");
    expect(result.error).toBeNull();
    expect(result.user).toMatchObject({ id: "u1" });
    expectNoSecrets(result);
    expect(calls.verifyOtp).toEqual([
      { email: "ana@example.com", token: "123456", type: "email" },
    ]);
    expect(cookieStore.has("essentia_refresh_token")).toBe(true);
    expect(calls.events.map((e) => e.outcome)).toEqual(["verify_success"]);
  });

  test("a wrong code counts and says how many are left", async () => {
    verifyAnswer = {
      data: { user: null, session: null },
      error: { status: 403, code: "otp_expired" },
    };
    codeFails = 1;
    const result = await auth.verifyEmail("ana@example.com", "123456");
    expect(result.error).toEqual({ code: "bad_code", remaining: 3 });
    expect(calls.events.map((e) => e.outcome)).toEqual(["verify_bad_code"]);
    expect(cookieStore.size).toBe(0);
  });

  test("an outage is not a wrong code", async () => {
    verifyAnswer = {
      data: { user: null, session: null },
      error: { status: 503 },
    };
    const result = await auth.verifyEmail("ana@example.com", "123456");
    expect(result.error).toEqual({ code: "generic" });
    expect(calls.events).toEqual([]);
  });

  test("the gateway's refusal is not a wrong code either: it spends no attempt, however many times", async () => {
    // The service key held here is not the one the gateway admits (rotated in
    // one place only): Kong answers 403 with its own body and no GoTrue code.
    verifyAnswer = {
      data: { user: null, session: null },
      error: { status: 403, message: "You cannot consume this service" },
    };
    codeFails = 4;
    for (let attempt = 0; attempt < 3; attempt++) {
      const result = await auth.verifyEmail("ana@example.com", "123456");
      expect(result.error).toEqual({ code: "generic" });
    }
    expect(calls.events).toEqual([]);
    expect(cookieStore.size).toBe(0);
  });

  test("a CONFIRMED account is answered exactly as a wrong code: the Auth server is not asked, nobody is signed in", async () => {
    // A reset code also verifies as `type: "email"` on the Auth server: without
    // this gate it would be a passwordless login.
    eligibility = "not_eligible";
    codeFails = 1;
    const result = await auth.verifyEmail("ana@example.com", "123456");
    expect(result.error).toEqual({ code: "bad_code", remaining: 3 });
    expect(result.user).toBeNull();
    expect(calls.verifyOtp).toEqual([]);
    expect(calls.events.map((e) => e.outcome)).toEqual(["verify_bad_code"]);
    expect(cookieStore.size).toBe(0);
  });

  test("an address with no account spends an attempt too, and closes the flow at the last one", async () => {
    eligibility = "not_eligible";
    codeFails = 4;
    const result = await auth.verifyEmail("nobody@example.com", "123456");
    expect(result.error).toEqual({ code: "throttled", reason: "attempts" });
    expect(calls.verifyOtp).toEqual([]);
  });

  test("a lookup that could not be made is a generic failure and spends nothing", async () => {
    eligibility = "unavailable";
    const result = await auth.verifyEmail("ana@example.com", "123456");
    expect(result.error).toEqual({ code: "generic" });
    expect(calls.events).toEqual([]);
    expect(calls.verifyOtp).toEqual([]);
  });

  test("out of attempts the flow is closed before the Auth server is asked", async () => {
    codeFails = 5;
    const result = await auth.verifyEmail("ana@example.com", "123456");
    expect(result.error).toEqual({ code: "throttled", reason: "attempts" });
    expect(calls.verifyOtp).toEqual([]);
  });
});

// ---- reset -----------------------------------------------------------------

describe("sendResetPasswordEmail and resendVerificationEmail", () => {
  test("everybody is told the code is on its way, and the code is asked for after the answer", async () => {
    const result = await auth.sendResetPasswordEmail("Nobody@Example.com ");
    expect(result).toEqual({ ok: true, code: null });
    expect(calls.codes).toEqual([
      { flow: "reset", address: "nobody@example.com" },
    ]);
    expect(calls.events.map((e) => e.outcome)).toEqual(["reset_requested"]);
  });

  test("a malformed address is refused", async () => {
    expect(await auth.sendResetPasswordEmail("nope")).toEqual({
      ok: false,
      code: "invalid",
    });
    expect(calls.codes).toEqual([]);
  });

  test("the verification code is asked the same way", async () => {
    const result = await auth.resendVerificationEmail("ana@example.com");
    expect(result).toEqual({ ok: true, code: null });
    expect(calls.codes).toEqual([
      { flow: "verify", address: "ana@example.com" },
    ]);
  });
});

describe("resetPassword", () => {
  const recovery = {
    data: {
      user: { id: "u1", email: "ana@example.com" },
      session: { access_token: "temp-access", refresh_token: "temp-refresh" },
    },
    error: null,
  };

  test("a good code sets the password with the admin API, ends every session and signs nobody in", async () => {
    verifyAnswer = recovery;
    const result = await auth.resetPassword(
      "ana@example.com",
      "123456",
      "newpassw0rd",
    );
    expect(result).toEqual({ ok: true, error: null });

    expect(calls.verifyOtp).toEqual([
      { email: "ana@example.com", token: "123456", type: "recovery" },
    ]);
    expect(calls.updateUser).toEqual([
      { id: "u1", input: { password: "newpassw0rd" } },
    ]);
    // The temporary session is used to end every session, then thrown away.
    expect(calls.adminSignOut).toEqual([
      { token: "temp-access", scope: "global" },
    ]);
    // And the assistants connected to the account go with them.
    expect(calls.assistants).toEqual(["u1"]);
    expect(cookieStore.size).toBe(0);
    expect(calls.events.map((e) => e.outcome)).toEqual(["reset_success"]);
    expect(calls.cleared).toEqual(["ana@example.com"]);
  });

  test("finding the temporary session already gone is the goal, not a failure: GoTrue ends every session when the admin API changes the password, so nothing is logged", async () => {
    verifyAnswer = recovery;
    adminSignOutAnswer = {
      error: { name: "AuthSessionMissingError", status: 400 },
    };
    const errors: unknown[][] = [];
    const real = console.error;
    console.error = (...args: unknown[]) => void errors.push(args);
    try {
      const result = await auth.resetPassword(
        "ana@example.com",
        "123456",
        "newpassw0rd",
      );
      expect(result).toEqual({ ok: true, error: null });
    } finally {
      console.error = real;
    }
    expect(errors).toEqual([]);
  });

  test("a real failure to end the sessions is still logged (the password has changed all the same)", async () => {
    verifyAnswer = recovery;
    adminSignOutAnswer = { error: { status: 500 } };
    const errors: unknown[][] = [];
    const real = console.error;
    console.error = (...args: unknown[]) => void errors.push(args);
    try {
      const result = await auth.resetPassword(
        "ana@example.com",
        "123456",
        "newpassw0rd",
      );
      expect(result).toEqual({ ok: true, error: null });
    } finally {
      console.error = real;
    }
    expect(errors.map((args) => args[0])).toEqual([
      "[auth] sessions not revoked after a reset",
    ]);
  });

  test("a wrong code counts and says how many are left", async () => {
    verifyAnswer = {
      data: { user: null, session: null },
      error: { status: 403, code: "otp_expired" },
    };
    codeFails = 2;
    const result = await auth.resetPassword(
      "ana@example.com",
      "123456",
      "newpassw0rd",
    );
    expect(result).toEqual({
      ok: false,
      error: { code: "bad_code", remaining: 2 },
    });
    expect(calls.updateUser).toEqual([]);
    expect(calls.events.map((e) => e.outcome)).toEqual(["reset_bad_code"]);
  });

  test("the last wrong code closes the flow", async () => {
    verifyAnswer = {
      data: { user: null, session: null },
      error: { status: 403, code: "otp_expired" },
    };
    codeFails = 4;
    const result = await auth.resetPassword(
      "ana@example.com",
      "123456",
      "newpassw0rd",
    );
    expect(result).toEqual({
      ok: false,
      error: { code: "throttled", reason: "attempts" },
    });
  });

  test("an outage is not a wrong code", async () => {
    verifyAnswer = {
      data: { user: null, session: null },
      error: { name: "AuthRetryableFetchError", status: 0 },
    };
    const result = await auth.resetPassword(
      "ana@example.com",
      "123456",
      "newpassw0rd",
    );
    expect(result).toEqual({ ok: false, error: { code: "generic" } });
    expect(calls.events).toEqual([]);
  });

  test("the gateway's refusal is not a wrong code either: it spends no attempt", async () => {
    verifyAnswer = {
      data: { user: null, session: null },
      error: { status: 401, message: "No API key found in request" },
    };
    const result = await auth.resetPassword(
      "ana@example.com",
      "123456",
      "newpassw0rd",
    );
    expect(result).toEqual({ ok: false, error: { code: "generic" } });
    expect(calls.events).toEqual([]);
  });

  test("a password the Auth server refuses is a generic failure, and nothing is recorded as success", async () => {
    verifyAnswer = recovery;
    updateUserAnswer = { error: { status: 422, code: "weak_password" } };
    const result = await auth.resetPassword(
      "ana@example.com",
      "123456",
      "newpassw0rd",
    );
    expect(result).toEqual({ ok: false, error: { code: "generic" } });
    expect(calls.events).toEqual([]);
    expect(calls.cleared).toEqual([]);
  });

  test("sessions that could not be ended do not undo the reset", async () => {
    verifyAnswer = recovery;
    adminSignOutAnswer = { error: { status: 500 } };
    const result = await auth.resetPassword(
      "ana@example.com",
      "123456",
      "newpassw0rd",
    );
    expect(result).toEqual({ ok: true, error: null });
  });

  test("a code of the wrong shape or a short password never reaches the Auth server", async () => {
    expect(
      (await auth.resetPassword("ana@example.com", "12ab56", "newpassw0rd")).ok,
    ).toBe(false);
    expect(
      (await auth.resetPassword("ana@example.com", "123456", "short")).ok,
    ).toBe(false);
    expect(calls.verifyOtp).toEqual([]);
  });
});

// ---- who is signed in ------------------------------------------------------

describe("getSessionUser", () => {
  test("no cookie: nobody, and the Auth server is not asked", async () => {
    expect(await auth.getSessionUser()).toEqual({ user: null, role: null });
    expect(calls.getUser).toEqual([]);
  });

  test("a valid token: the user from the Auth server, the role and the language from the profile", async () => {
    cookieStore.set("essentia_access_token", { value: "tok" });
    const result = await auth.getSessionUser();
    expect(calls.getUser).toEqual(["tok"]);
    expect(result).toEqual({
      user: { id: "u1", email: "ana@example.com", name: "Ana" },
      role: "client",
      preferredLanguage: "es",
    });
  });

  test("an account with no name in its metadata (it came from the old backend) takes the profile's", async () => {
    cookieStore.set("essentia_access_token", { value: "tok" });
    getUserAnswer = {
      data: { user: { id: "u1", email: "ana@example.com", user_metadata: {} } },
      error: null,
    };
    const result = await auth.getSessionUser();
    expect(result.user?.name).toBe("Ana Perez");
  });

  test("a token the Auth server refuses is nobody", async () => {
    cookieStore.set("essentia_access_token", { value: "tok" });
    getUserAnswer = {
      data: { user: null },
      error: { status: 401, code: "bad_jwt" },
    };
    expect(await auth.getSessionUser()).toEqual({ user: null, role: null });
  });
});

// ---- sign out --------------------------------------------------------------

describe("signOut", () => {
  test("ends THIS session on the Auth server (local scope) and clears both cookies", async () => {
    cookieStore.set("essentia_access_token", { value: "tok" });
    cookieStore.set("essentia_refresh_token", { value: "ref" });
    expect(await auth.signOut()).toEqual({ ok: true });
    expect(calls.adminSignOut).toEqual([{ token: "tok", scope: "local" }]);
    expect(cookieStore.size).toBe(0);
  });

  test("the cookies are cleared even when the Auth server cannot be told", async () => {
    cookieStore.set("essentia_access_token", { value: "tok" });
    cookieStore.set("essentia_refresh_token", { value: "ref" });
    adminSignOutAnswer = { error: { status: 500 } };
    expect(await auth.signOut()).toEqual({ ok: true });
    expect(cookieStore.size).toBe(0);
  });

  test("with only the refresh cookie (the access cookie expired) the refresh token is exchanged FIRST and the new access token revokes the session", async () => {
    cookieStore.set("essentia_refresh_token", { value: "ref-only" });
    await auth.signOut();
    expect(calls.refresh).toEqual(["ref-only"]);
    expect(calls.adminSignOut).toEqual([
      { token: "renewed-access", scope: "local" },
    ]);
    expect(cookieStore.size).toBe(0);
  });

  test("a session the Auth server no longer has (the password was changed elsewhere) is not logged as a failure", async () => {
    cookieStore.set("essentia_access_token", { value: "tok" });
    cookieStore.set("essentia_refresh_token", { value: "ref" });
    adminSignOutAnswer = {
      error: { name: "AuthSessionMissingError", status: 400 },
    };
    const errors: unknown[][] = [];
    const real = console.error;
    console.error = (...args: unknown[]) => void errors.push(args);
    try {
      expect(await auth.signOut()).toEqual({ ok: true });
    } finally {
      console.error = real;
    }
    expect(errors).toEqual([]);
    expect(cookieStore.size).toBe(0);
  });

  test("with a refresh token the Auth server no longer knows, nothing is revoked and the cookies are still cleared", async () => {
    cookieStore.set("essentia_refresh_token", { value: "dead-ref" });
    refreshAnswer = {
      data: { session: null },
      error: { status: 400, code: "refresh_token_not_found" },
    };
    await auth.signOut();
    expect(calls.adminSignOut).toEqual([]);
    expect(cookieStore.size).toBe(0);
  });

  test("with no cookie of the session nothing is sent, and the old backend's are still cleared", async () => {
    cookieStore.set("insforge_access_token", { value: "old" });
    await auth.signOut();
    expect(calls.refresh).toEqual([]);
    expect(calls.adminSignOut).toEqual([]);
    expect(cookieStore.size).toBe(0);
  });
});
