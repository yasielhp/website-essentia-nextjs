/**
 * What the tests of the inbox's server core stand on, for tests only: nothing
 * in the app imports this file. It replaces, for the length of a test file,
 * the two things the door of `admin-call.ts` reaches outside itself: the
 * session check (`requireRole`) and the database client (`getAdminClient`).
 *
 * `mock.module` is process-wide: `install()` records the real modules first
 * and `restore()` puts them back, and a test file calls them in `beforeAll`
 * and `afterAll`. The modules under test are imported AFTER `install()`.
 */

import { mock } from "bun:test";

export const ADMIN_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

export type HarnessState = {
  /** The role of whoever is asking; null means no valid session. */
  role: string | null;
  /** The session check never answers. */
  authHangs: boolean;
  /** Every session check: what it was given. */
  asked: { token: unknown; allowed: unknown }[];
  /** Whether the database client was made at all (it must not be for a stranger). */
  clientMade: boolean;
  /** The database the call is handed. */
  database: unknown;
  /** The storage the call is handed. */
  storage: unknown;
};

export function adminHarness() {
  const state: HarnessState = {
    role: "admin",
    authHangs: false,
    asked: [],
    clientMade: false,
    database: null,
    storage: null,
  };
  let real: {
    guard: Record<string, unknown>;
    admin: Record<string, unknown>;
  } | null = null;

  return {
    state,
    reset() {
      state.role = "admin";
      state.authHangs = false;
      state.asked = [];
      state.clientMade = false;
    },
    async install() {
      const captured = {
        guard: { ...(await import("@/lib/auth-guard")) },
        admin: { ...(await import("@/lib/insforge-admin")) },
      };
      real = captured;
      const guard =
        captured.guard as unknown as typeof import("@/lib/auth-guard");
      mock.module("@/lib/auth-guard", () => ({
        ...captured.guard,
        requireRole: async (token: unknown, allowed: string[]) => {
          state.asked.push({ token, allowed });
          if (state.authHangs) await new Promise(() => {});
          if (!token || !state.role) {
            throw new guard.AuthError("Authentication required", 401);
          }
          if (!allowed.includes(state.role)) {
            throw new guard.AuthError("Insufficient permissions", 403);
          }
          return {
            userId: ADMIN_ID,
            email: null,
            verifiedEmail: null,
            role: state.role,
          };
        },
      }));
      mock.module("@/lib/insforge-admin", () => ({
        ...captured.admin,
        getAdminClient: () => {
          state.clientMade = true;
          return { database: state.database, storage: state.storage };
        },
      }));
    },
    restore() {
      if (!real) return;
      mock.module("@/lib/auth-guard", () => real!.guard);
      mock.module("@/lib/insforge-admin", () => real!.admin);
    },
  };
}

/** A storage of the bucket's shape that records what it is asked. */
export function fakeStorage(
  options: { signError?: string | null; signedUrl?: string } = {},
) {
  const signed: {
    bucket: string;
    path: string;
    expiresIn: number;
    options: unknown;
  }[] = [];
  const storage = {
    from: (bucket: string) => ({
      createSignedUrl: async (
        path: string,
        expiresIn: number,
        opts?: unknown,
      ) => {
        signed.push({ bucket, path, expiresIn, options: opts });
        return options.signError
          ? { data: null, error: { message: options.signError } }
          : {
              data: {
                signedUrl:
                  options.signedUrl ??
                  `https://storage.test/object/sign/${bucket}/${path}?token=t`,
              },
              error: null,
            };
      },
      upload: async () => ({ data: null, error: { message: "not expected" } }),
    }),
  };
  return { storage, signed };
}
