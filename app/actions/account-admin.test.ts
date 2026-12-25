import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

/**
 * The actions that change somebody's auth account: create one, set a password,
 * change the address, set the language. Run for real with the guard
 * (`@/lib/auth-guard`), the Auth server's admin API and the database replaced.
 * What is pinned: who may do what (checked BEFORE the Auth server is touched),
 * and that every change goes through the admin API (`updateUserById`,
 * `createUser`) with the service key, never a database function.
 */

type Caller = { userId: string; role: string; verifiedEmail?: string | null };
let caller: Caller | null;
let guardError: string | null;

let updateAnswer: { error: { message?: string } | null };
let createAnswer: {
  data: { user: { id: string } | null } | null;
  error: { message?: string } | null;
};
let getUserAnswer: { data: { user: { id: string } | null } };
const adminCalls = {
  update: [] as { id: string; input: unknown }[],
  create: [] as unknown[],
  profileUpdates: [] as { table: string; patch: unknown; id: unknown }[],
  profileLanguage: [] as { patch: unknown; id: unknown }[],
};
let accessToken: string | null = "tok";
const cookieWrites: { name: string; value: string; options?: unknown }[] = [];
const signIns: { email: string; password: string }[] = [];
let signInAnswer: {
  data: { session: { access_token: string; refresh_token: string } | null };
  error: { status?: number; code?: string } | null;
};
let signInThrows = false;
let profileUpdateAnswer: { error: { message?: string } | null };

const real = {
  guard: { ...(await import("@/lib/auth-guard")) },
  admin: { ...(await import("@/lib/insforge-admin")) },
  server: { ...(await import("@/lib/insforge-server")) },
  headers: { ...(await import("next/headers")) },
  authClient: { ...(await import("@/lib/auth-client")) },
  oauth: { ...(await import("@/lib/oauth/server")) },
};

/** Whose connected assistants were cut off. */
const assistants: string[] = [];
mock.module("@/lib/oauth/server", () => ({
  ...real.oauth,
  revokeAllConnections: async (id: string) => {
    assistants.push(id);
  },
}));

mock.module("@/lib/auth-client", () => ({
  ...real.authClient,
  createAuthClient: () => ({
    signInWithPassword: async (input: { email: string; password: string }) => {
      signIns.push(input);
      if (signInThrows) throw new Error("connection reset");
      return signInAnswer;
    },
  }),
}));

mock.module("@/lib/auth-guard", () => ({
  ...real.guard,
  authenticate: async () => {
    if (guardError) throw new real.guard.AuthError(guardError, 401);
    return caller;
  },
  requireRole: async (_token: unknown, allowed: string[]) => {
    if (guardError) throw new real.guard.AuthError(guardError, 401);
    if (!caller || !allowed.includes(caller.role)) {
      throw new real.guard.AuthError("Insufficient permissions", 403);
    }
    return caller;
  },
}));
mock.module("@/lib/insforge-admin", () => ({
  ...real.admin,
  getAdminClient: () => ({
    auth: {
      admin: {
        updateUserById: async (id: string, input: unknown) => {
          adminCalls.update.push({ id, input });
          return updateAnswer;
        },
        createUser: async (input: unknown) => {
          adminCalls.create.push(input);
          return createAnswer;
        },
      },
    },
    database: {
      from: (table: string) => ({
        update: (patch: unknown) => ({
          eq: async (_column: string, id: unknown) => {
            adminCalls.profileUpdates.push({ table, patch, id });
            return profileUpdateAnswer;
          },
        }),
      }),
    },
  }),
}));
mock.module("@/lib/insforge-server", () => ({
  ...real.server,
  createInsForgeServerClient: async () => ({
    accessToken,
    auth: { getUser: async () => getUserAnswer },
    database: {
      from: () => ({
        update: (patch: unknown) => ({
          eq: async (_c: string, id: unknown) => {
            adminCalls.profileLanguage.push({ patch, id });
            return { error: null };
          },
        }),
      }),
    },
  }),
}));
mock.module("next/headers", () => ({
  ...real.headers,
  cookies: async () => ({
    set: (name: string, value: string, options?: unknown) => {
      cookieWrites.push({ name, value, options });
    },
    get: () => undefined,
    has: () => false,
  }),
}));

afterAll(() => {
  mock.module("@/lib/auth-guard", () => real.guard);
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/lib/insforge-server", () => real.server);
  mock.module("next/headers", () => real.headers);
  mock.module("@/lib/auth-client", () => real.authClient);
  mock.module("@/lib/oauth/server", () => real.oauth);
});

const { setUserPassword } = await import("@/actions/set-user-password");
const { updateUserProfile } = await import("@/actions/update-user-profile");
const { createUserAccount } = await import("@/actions/create-user-account");
const { setPreferredLanguage } = await import("@/actions/preferred-language");

beforeEach(() => {
  caller = { userId: "admin-1", role: "admin" };
  guardError = null;
  updateAnswer = { error: null };
  createAnswer = { data: { user: { id: "new-1" } }, error: null };
  getUserAnswer = { data: { user: { id: "u1" } } };
  profileUpdateAnswer = { error: null };
  accessToken = "tok";
  for (const list of Object.values(adminCalls)) list.length = 0;
  cookieWrites.length = 0;
  signIns.length = 0;
  assistants.length = 0;
  signInThrows = false;
  signInAnswer = {
    data: { session: { access_token: "new-access", refresh_token: "new-ref" } },
    error: null,
  };
});

describe("setUserPassword", () => {
  test("an administrator sets any account's password through the admin API", async () => {
    expect(await setUserPassword("tok", "u9", "longenough")).toEqual({
      error: null,
    });
    expect(adminCalls.update).toEqual([
      { id: "u9", input: { password: "longenough" } },
    ]);
    expect(assistants).toEqual(["u9"]);
  });

  test("anybody sets their OWN password", async () => {
    caller = { userId: "u1", role: "client" };
    expect(await setUserPassword("tok", "u1", "longenough")).toEqual({
      error: null,
    });
    expect(adminCalls.update).toHaveLength(1);
  });

  describe("her own password: the Auth server ends every session of the account when the admin API changes it", () => {
    const self = {
      userId: "u1",
      role: "client",
      verifiedEmail: "ana@example.com",
    };

    test("she is signed in again with the new password and her cookies are rewritten", async () => {
      caller = self;
      expect(await setUserPassword("tok", "u1", "longenough")).toEqual({
        error: null,
      });
      expect(signIns).toEqual([
        { email: "ana@example.com", password: "longenough" },
      ]);
      const written = Object.fromEntries(
        cookieWrites.map((write) => [write.name, write.value]),
      );
      expect(written.essentia_access_token).toBe("new-access");
      expect(written.essentia_refresh_token).toBe("new-ref");
    });

    test("an administrator changing HER OWN password is the same", async () => {
      caller = { ...self, role: "admin" };
      await setUserPassword("tok", "u1", "longenough");
      expect(signIns).toHaveLength(1);
    });

    test("an administrator changing SOMEBODY ELSE's does not touch her own session", async () => {
      caller = {
        userId: "admin-1",
        role: "admin",
        verifiedEmail: "boss@example.com",
      };
      await setUserPassword("tok", "u9", "longenough");
      expect(signIns).toEqual([]);
      expect(cookieWrites).toEqual([]);
    });

    test("a refused change signs nobody in", async () => {
      caller = self;
      updateAnswer = { error: { message: "Password is too weak" } };
      await setUserPassword("tok", "u1", "longenough");
      expect(assistants).toEqual([]);
      expect(signIns).toEqual([]);
      expect(cookieWrites).toEqual([]);
    });

    test("when the new session cannot be started the change still stands and nothing is thrown", async () => {
      caller = self;
      signInAnswer = {
        data: { session: null },
        error: { status: 500, code: "unexpected_failure" },
      };
      const real = console.error;
      const logged: unknown[][] = [];
      console.error = (...args: unknown[]) => void logged.push(args);
      try {
        expect(await setUserPassword("tok", "u1", "longenough")).toEqual({
          error: null,
        });
        signInThrows = true;
        expect(await setUserPassword("tok", "u1", "longenough")).toEqual({
          error: null,
        });
      } finally {
        console.error = real;
      }
      expect(cookieWrites).toEqual([]);
      expect(logged).toHaveLength(2);
    });

    test("with no address on the session there is nobody to sign in", async () => {
      caller = { userId: "u1", role: "client", verifiedEmail: null };
      await setUserPassword("tok", "u1", "longenough");
      expect(signIns).toEqual([]);
    });
  });

  test("a non-admin cannot set somebody else's: the admin API is never reached", async () => {
    caller = { userId: "u1", role: "staff" };
    const result = await setUserPassword("tok", "u2", "longenough");
    expect(result.error).toContain("permisos");
    expect(adminCalls.update).toEqual([]);
  });

  test("no session: refused before anything", async () => {
    guardError = "Authentication required";
    expect(await setUserPassword(null, "u1", "longenough")).toEqual({
      error: "Authentication required",
    });
    expect(adminCalls.update).toEqual([]);
  });

  test("a short password is refused (8 characters, as the forms say)", async () => {
    const result = await setUserPassword("tok", "u1", "short");
    expect(result.error).toContain("8 caracteres");
    expect(adminCalls.update).toEqual([]);
  });

  test("the Auth server's refusal comes back as the message", async () => {
    updateAnswer = { error: { message: "Password is too weak" } };
    expect(await setUserPassword("tok", "u1", "longenough")).toEqual({
      error: "Password is too weak",
    });
  });
});

describe("updateUserProfile", () => {
  const input = {
    userId: "u9",
    email: " New@Example.com ",
    currentEmail: "old@example.com",
    firstName: "Ana",
    lastName: "Perez",
    phone: "",
    gender: null,
    preferredLanguage: "es",
    role: "staff",
  } as never;

  test("a changed address goes to the Auth server, lowercased and confirmed, then to the profile", async () => {
    expect(await updateUserProfile("tok", input)).toEqual({ error: null });
    expect(adminCalls.update).toEqual([
      { id: "u9", input: { email: "new@example.com", email_confirm: true } },
    ]);
    expect(adminCalls.profileUpdates).toHaveLength(1);
    expect(adminCalls.profileUpdates[0].id).toBe("u9");
  });

  test("an unchanged address does not touch the Auth server", async () => {
    await updateUserProfile("tok", {
      ...(input as object),
      email: "OLD@example.com",
    } as never);
    expect(adminCalls.update).toEqual([]);
    expect(adminCalls.profileUpdates).toHaveLength(1);
  });

  test("a refusal of the Auth server stops the save and names the cause", async () => {
    updateAnswer = { error: { message: "Email already in use" } };
    const result = await updateUserProfile("tok", input);
    expect(result.error).toContain("Error al actualizar el email");
    expect(result.error).toContain("Email already in use");
    expect(adminCalls.profileUpdates).toEqual([]);
  });

  test("only an administrator: anybody else is refused before anything is written", async () => {
    caller = { userId: "u1", role: "staff" };
    const result = await updateUserProfile("tok", input);
    expect(result.error).toBeTruthy();
    expect(adminCalls.update).toEqual([]);
    expect(adminCalls.profileUpdates).toEqual([]);
  });
});

describe("createUserAccount", () => {
  test("an administrator creates a CONFIRMED account through the admin API, which never signs her in", async () => {
    const result = await createUserAccount(
      "tok",
      " New@Example.com ",
      "longenough",
      " Ana ",
    );
    expect(result).toEqual({ userId: "new-1", error: null });
    expect(adminCalls.create).toEqual([
      {
        email: "new@example.com",
        password: "longenough",
        email_confirm: true,
        user_metadata: { name: "Ana", full_name: "Ana" },
      },
    ]);
  });

  test("the Auth server's refusal comes back as the message", async () => {
    createAnswer = {
      data: null,
      error: {
        message: "A user with this email address has already been registered",
      },
    };
    const result = await createUserAccount(
      "tok",
      "a@b.co",
      "longenough",
      "Ana",
    );
    expect(result.userId).toBeNull();
    expect(result.error).toContain("already been registered");
  });

  test("a non-administrator is refused before anything is created", async () => {
    caller = { userId: "u1", role: "staff" };
    const result = await createUserAccount(
      "tok",
      "a@b.co",
      "longenough",
      "Ana",
    );
    expect(result.userId).toBeNull();
    expect(adminCalls.create).toEqual([]);
  });
});

describe("setPreferredLanguage", () => {
  test("a signed-in person's profile is updated, the id coming from the Auth server's answer", async () => {
    await setPreferredLanguage("es");
    expect(adminCalls.profileLanguage).toEqual([
      { patch: { preferred_language: "es" }, id: "u1" },
    ]);
  });

  test("with no token the profile is left alone", async () => {
    accessToken = null;
    await setPreferredLanguage("es");
    expect(adminCalls.profileLanguage).toEqual([]);
  });

  test("a token the Auth server does not know leaves the profile alone", async () => {
    getUserAnswer = { data: { user: null } };
    await setPreferredLanguage("es");
    expect(adminCalls.profileLanguage).toEqual([]);
  });

  test("a language the site does not have is ignored", async () => {
    await setPreferredLanguage("xx");
    expect(adminCalls.profileLanguage).toEqual([]);
  });
});
