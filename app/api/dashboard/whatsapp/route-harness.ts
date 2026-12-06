/**
 * What the tests of the inbox's routes stand on, for tests only: nothing in
 * the app imports this file. It is the harness of the server core
 * (`app/lib/whatsapp/inbox/admin-harness.ts`: the session check and the
 * database client replaced) plus the one thing the routes ask first,
 * `requireApiRole`, which the real module answers through its OWN copy of
 * `requireRole` (a replacement of the export does not reach it) and would
 * therefore go to the Auth server. Here it reads the bearer header as the real
 * one does and asks the harness's role check, so a test can see what role was
 * asked for.
 *
 * `install()` goes in `beforeAll`, `restore()` in `afterAll`; the routes are
 * imported AFTER `install()`.
 */

import { mock } from "bun:test";
import { adminHarness } from "@/lib/whatsapp/inbox/admin-harness";

export function routeHarness() {
  const base = adminHarness();
  return {
    ...base,
    async install() {
      await base.install();
      const faked = { ...(await import("@/lib/auth-guard")) };
      mock.module("@/lib/auth-guard", () => ({
        ...faked,
        requireApiRole: async (request: Request, allowed: string[]) => {
          const bearer = faked.getBearerToken(request);
          if (!bearer) {
            throw new faked.AuthError("Authentication required", 401);
          }
          return faked.requireRole(bearer, allowed as never);
        },
      }));
    },
  };
}
