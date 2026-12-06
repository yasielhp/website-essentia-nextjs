/**
 * The test bench every test of the agent's server code stands on: the session
 * check and the database replaced, and nothing else. For tests only: nothing
 * in the app imports this file.
 *
 *  - `requireRole` is replaced by a check against `role` (so a test can be an
 *    administrator, a staff member, a partner, a client, or nobody) that
 *    records what it was asked, and can be made to hang;
 *  - `getAdminClient` is replaced by the in-memory tables of `fake-agent-db.ts`.
 *
 * `mock.module` is process-wide, so `install` takes a COPY of each real
 * module's exports before replacing it and `uninstall` puts them back (the
 * namespace object itself follows the replacement, and putting that back would
 * put the fake back).
 *
 * Nothing here can reach a network: the model is a fake the test hands in, the
 * tools' dependencies are fakes, and `fetch` is the test's own.
 */

import { mock } from "bun:test";
import {
  fakeAgentDb,
  type Answer,
  type Kind,
  type Tables,
} from "./fake-agent-db";
import type { Step } from "@/lib/campaigns/fake-db";

export const ADMIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const OTHER_ADMIN = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const TOKEN = "token-of-the-administrator";

export type Answerer = (
  table: string,
  kind: Kind,
  chain: Step[],
) => Answer | undefined | Promise<Answer | undefined>;

export function agentHarness() {
  let real: {
    guard: typeof import("@/lib/auth-guard");
    admin: typeof import("@/lib/insforge-admin");
  } | null = null;

  const bench = {
    /** The role of whoever calls; null is nobody (no session). */
    role: "admin" as string | null,
    userId: ADMIN,
    /** Makes the session check never answer. */
    authHangs: false,
    asked: [] as { token: unknown; allowed: unknown }[],
    store: fakeAgentDb({}),
    /** Starts every test from a clean slate. */
    reset(tables: Tables = {}, answer?: Answerer) {
      bench.role = "admin";
      bench.userId = ADMIN;
      bench.authHangs = false;
      bench.asked = [];
      bench.store = fakeAgentDb(tables, { answer });
    },
    async install() {
      real = {
        guard: { ...(await import("@/lib/auth-guard")) },
        admin: { ...(await import("@/lib/insforge-admin")) },
      };
      const guard = real.guard;
      const admin = real.admin;
      mock.module("@/lib/auth-guard", () => ({
        ...guard,
        requireRole: async (token: unknown, allowed: string[]) => {
          bench.asked.push({ token, allowed });
          if (bench.authHangs) await new Promise(() => {});
          if (!token || !bench.role) {
            throw new guard.AuthError("Authentication required", 401);
          }
          if (!allowed.includes(bench.role)) {
            throw new guard.AuthError("Insufficient permissions", 403);
          }
          return {
            userId: bench.userId,
            email: null,
            verifiedEmail: null,
            role: bench.role,
          };
        },
        requireApiRole: async (request: Request, allowed: string[]) => {
          const header = request.headers.get("authorization");
          const token = header?.toLowerCase().startsWith("bearer ")
            ? header.slice(7).trim()
            : null;
          if (!token) throw new guard.AuthError("Authentication required", 401);
          bench.asked.push({ token, allowed });
          if (!bench.role) {
            throw new guard.AuthError("Invalid or expired session", 401);
          }
          if (!allowed.includes(bench.role)) {
            throw new guard.AuthError("Insufficient permissions", 403);
          }
          return {
            userId: bench.userId,
            email: null,
            verifiedEmail: null,
            role: bench.role,
          };
        },
      }));
      mock.module("@/lib/insforge-admin", () => ({
        ...admin,
        getAdminClient: () => ({ database: bench.store.db }),
      }));
    },
    uninstall() {
      if (!real) return;
      mock.module("@/lib/auth-guard", () => real!.guard);
      mock.module("@/lib/insforge-admin", () => real!.admin);
      real = null;
    },
  };
  return bench;
}

/** A prompt row as the table holds it. */
export function promptRow(
  overrides: Record<string, unknown> & { version: number },
): Record<string, unknown> {
  const status = (overrides.status as string | undefined) ?? "draft";
  return {
    id: `00000000-0000-4000-8000-${String(overrides.version).padStart(12, "0")}`,
    body: `prompt text ${overrides.version}`,
    status,
    created_by: ADMIN,
    created_at: "2026-12-01T09:00:00.000Z",
    published_at: status === "draft" ? null : "2026-12-01T09:30:00.000Z",
    note: null,
    updated_at: "2026-12-01T09:00:00.000Z",
    ...overrides,
  };
}
