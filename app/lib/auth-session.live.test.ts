import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { NextRequest } from "next/server";
import {
  LIVE,
  adminSql,
  authGatewayMode,
  createScratchSchema,
  dropScratchSchema,
  jwtClaims,
  liveStack,
  mintJwt,
  scrubEnvironment,
  sleep,
  guardFetchToLocal,
  waitForPostgrest,
  type GatewayMode,
  type LiveStack,
} from "@/lib/live-local";

/**
 * The session and account code of the app against a REAL GoTrue (and the
 * PostgREST in front of the scratch `profiles` table): sign-up, sign-in, the
 * claims of the access token, `authenticate()`, the refresh exchange and how
 * its failures are classified, the six-digit account codes, the admin API's
 * password, e-mail and sign-out calls, and the import of a user with its
 * bcrypt hash. SKIPPED unless `SUPABASE_LIVE_LOCAL` is set; how to run it is in
 * `app/lib/live-local.ts`.
 *
 * Written against GoTrue 2.186.0 (the local stack of the Supabase CLI). What
 * depends on that version is said where it is asserted: the error CODES and
 * statuses, the reuse interval and what a reuse beyond it does, the
 * `session_id` claim, `password_hash` on `createUser`, and the revocation of
 * every session by a password change. The VPS's image must be read and these
 * tests run against an equivalent stack before the cutover.
 *
 * Mocked, because they cannot exist outside Next or are not the subject:
 * `next/headers` (a cookie jar and a request's headers), the mailer, and the
 * COUNTERS of `auth-security` (the lock and the throttles, which are plain
 * table reads and writes): its `findAccount` is the real one.
 */

type Shape = {
  name?: string;
  status?: number;
  code?: string;
  message?: string;
} | null;
const shape = (error: unknown): Shape => {
  if (!error) return null;
  const e = error as Record<string, unknown>;
  return {
    name: e.name as string | undefined,
    status: e.status as number | undefined,
    code: e.code as string | undefined,
    message: e.message as string | undefined,
  };
};

const PASSWORD = "Secret123";
const LONG = 60_000;

describe.skipIf(!LIVE)(
  "the session and account code against a real GoTrue",
  () => {
    let stack: LiveStack;
    let gateway: GatewayMode;
    let sql: ReturnType<typeof adminSql>;
    let restoreFetch: () => void;
    const restores: (() => void)[] = [];

    const jar = new Map<string, { value: string; options?: unknown }>();
    const sent: { to: string; subject: string; html: string }[] = [];
    const created = new Set<string>();
    const tag = Date.now().toString(36);
    let counter = 0;

    let admin: typeof import("@/lib/insforge-admin");
    let authClientModule: typeof import("@/lib/auth-client");
    let session: typeof import("@/lib/auth-session");
    let guard: typeof import("@/lib/auth-guard");
    let actions: typeof import("@/actions/auth");
    let mail: typeof import("@/lib/auth-mail");
    let cookiesModule: typeof import("@/lib/session-cookies");

    const auth = () => authClientModule.createAuthClient();
    const adminApi = () => admin.getAdminClient().auth.admin;

    type Account = { id: string; email: string };

    /** A confirmed account with a profile, by default; never by the public sign-up. */
    async function account(
      options: {
        confirmed?: boolean;
        profile?: boolean | string;
        role?: string;
        email?: string;
        password?: string;
      } = {},
    ): Promise<Account> {
      counter += 1;
      const email = (
        options.email ?? `live-auth-${tag}-${counter}@example.test`
      ).toLowerCase();
      const made = await adminApi().createUser({
        email,
        password: options.password ?? PASSWORD,
        email_confirm: options.confirmed ?? true,
        user_metadata: { name: "Ana", full_name: "Ana Live" },
      });
      expect(made.error).toBeNull();
      const id = made.data.user!.id;
      created.add(id);
      if (options.profile !== false) {
        const profile = await admin
          .getAdminClient()
          .database.from("profiles")
          .insert([
            {
              id,
              role: options.role ?? "client",
              email:
                typeof options.profile === "string" ? options.profile : email,
              first_name: "Ana",
              full_name: "Ana Live",
              preferred_language: "es",
            },
          ]);
        expect(profile.error).toBeNull();
      }
      return { id, email };
    }

    async function login(email: string, password = PASSWORD) {
      const answer = await auth().signInWithPassword({ email, password });
      expect(answer.error).toBeNull();
      return answer.data.session!;
    }

    /** The six digits of the last email sent to `to`. */
    function lastCode(to: string): string {
      const mails = sent.filter((mail) => mail.to === to);
      const html = mails[mails.length - 1]?.html ?? "";
      // Not a colour: `#103838` is six digits too.
      return /(?<![#\w])(\d{6})(?!\w)/.exec(html)?.[1] ?? "";
    }

    beforeAll(async () => {
      stack = liveStack();
      scrubEnvironment();
      restoreFetch = guardFetchToLocal();
      gateway = await authGatewayMode(stack);

      const realHeaders = await import("next/headers");
      mock.module("next/headers", () => ({
        ...realHeaders,
        cookies: async () => ({
          get: (name: string) =>
            jar.has(name) ? { name, value: jar.get(name)!.value } : undefined,
          has: (name: string) => jar.has(name),
          set: (name: string, value: string, options?: unknown) => {
            const o = options as { maxAge?: number } | undefined;
            if (value === "" || o?.maxAge === 0) jar.delete(name);
            else jar.set(name, { value, options });
          },
        }),
        headers: async () =>
          new Headers({
            "x-forwarded-for": "127.0.0.1",
            "user-agent": "live-test",
          }),
      }));
      restores.push(() => mock.module("next/headers", () => realHeaders));

      const realSend = await import("@/emails/send");
      mock.module("@/emails/send", () => ({
        ...realSend,
        sendEmail: async (args: {
          to: string;
          subject: string;
          html: string;
        }) => {
          sent.push({ to: args.to, subject: args.subject, html: args.html });
          return { error: null };
        },
      }));
      restores.push(() => mock.module("@/emails/send", () => realSend));

      // The newsletter box writes a contact (`contacts` is not in the scratch
      // schema); the answer is all `signUp` looks at.
      const realContacts = await import("@/lib/contacts/write-contact");
      mock.module("@/lib/contacts/write-contact", () => ({
        ...realContacts,
        writeContact: async () => "contact-1",
      }));
      restores.push(() =>
        mock.module("@/lib/contacts/write-contact", () => realContacts),
      );

      const realSecurity = await import("@/lib/auth-security");
      mock.module("@/lib/auth-security", () => ({
        ...realSecurity,
        // The counters read and write tables this test does not make.
        ipOverCeiling: async () => false,
        activeLock: async () => null,
        accountFailures: async () => 0,
        codeFailures: async () => 0,
        codeRequests: async () => 0,
        codeRequestsFromIp: async () => 0,
        signupsFromIp: async () => 0,
        recordAuthEvent: async () => {},
        clearLock: async () => {},
        createLock: async () => null,
        wait: async () => {},
        backoffMs: () => 0,
        clientIp: async () => "127.0.0.1",
        userAgent: async () => "live-test",
      }));
      restores.push(() =>
        mock.module("@/lib/auth-security", () => realSecurity),
      );

      sql = adminSql(stack);
      await createScratchSchema(sql, stack);
      await waitForPostgrest(stack, "profiles");

      admin = await import("@/lib/insforge-admin");
      authClientModule = await import("@/lib/auth-client");
      session = await import("@/lib/auth-session");
      guard = await import("@/lib/auth-guard");
      actions = await import("@/actions/auth");
      mail = await import("@/lib/auth-mail");
      cookiesModule = await import("@/lib/session-cookies");
    }, 120_000);

    afterAll(async () => {
      try {
        for (const id of created) await adminApi().deleteUser(id);
        await sql.unsafe(
          `DELETE FROM auth.users WHERE email LIKE 'live-%@example.test'`,
        );
        await dropScratchSchema(sql);
      } finally {
        await sql?.close();
        for (const restore of restores.reverse()) restore();
        restoreFetch?.();
      }
    }, 60_000);

    // -------------------------------------------------------------------------
    // The tokens
    // -------------------------------------------------------------------------

    describe("what a sign-in hands out", () => {
      test("the access token's claims are the ones the code reads (`exp`) and the ones it could; the refresh token is a short opaque string", async () => {
        const a = await account();
        const s = await login(a.email);

        const claims = jwtClaims(s.access_token);
        expect(claims.role).toBe("authenticated");
        expect(claims.aud).toBe("authenticated");
        expect(claims.sub).toBe(a.id);
        expect(claims.email).toBe(a.email);
        expect(claims.is_anonymous).toBe(false);
        expect(typeof claims.session_id).toBe("string");
        expect(typeof claims.iat).toBe("number");
        // GOTRUE_JWT_EXP = 3600, which the Cookie Policy says ("1 hour").
        expect((claims.exp as number) - (claims.iat as number)).toBe(3600);
        expect(s.expires_in).toBe(3600);
        expect(s.token_type).toBe("bearer");

        // What `session-cookies.ts` and `auth-session.ts` derive from it.
        expect(cookiesModule.jwtExpiresAt(s.access_token)).toBe(
          claims.exp as number,
        );
        expect(cookiesModule.isTokenExpiring(s.access_token, 60)).toBe(false);
        const options = session.accessCookieOptions(s.access_token);
        expect(options.expires?.getTime()).toBe((claims.exp as number) * 1000);
        expect(options.httpOnly).toBe(false);
        const secondsLeft = (options.expires!.getTime() - Date.now()) / 1000;
        expect(secondsLeft).toBeGreaterThan(3590);
        expect(secondsLeft).toBeLessThanOrEqual(3600);

        expect(s.refresh_token).toMatch(/^[A-Za-z0-9]{12}$/);
        expect(s.user.id).toBe(a.id);
      });

      test("the sign-in failures, as `classifyAuthError` reads them", async () => {
        const a = await account();
        const unconfirmed = await account({ confirmed: false });

        const wrong = await auth().signInWithPassword({
          email: a.email,
          password: "nope-nope",
        });
        expect(shape(wrong.error)).toMatchObject({
          status: 400,
          code: "invalid_credentials",
        });
        expect(session.classifyAuthError(wrong.error)).toBe(
          "invalid_credentials",
        );

        // An address nobody has gets the very same answer.
        const unknown = await auth().signInWithPassword({
          email: `live-nobody-${tag}@example.test`,
          password: "nope-nope",
        });
        expect(shape(unknown.error)).toMatchObject({
          status: 400,
          code: "invalid_credentials",
        });

        const notConfirmed = await auth().signInWithPassword({
          email: unconfirmed.email,
          password: PASSWORD,
        });
        expect(shape(notConfirmed.error)).toMatchObject({
          status: 400,
          code: "email_not_confirmed",
        });
        expect(session.classifyAuthError(notConfirmed.error)).toBe(
          "unconfirmed",
        );

        // The address is matched without regard to case.
        const upper = await auth().signInWithPassword({
          email: a.email.toUpperCase(),
          password: PASSWORD,
        });
        expect(upper.error).toBeNull();
      });
    });

    // -------------------------------------------------------------------------
    // authenticate()
    // -------------------------------------------------------------------------

    describe("authenticate() with real tokens", () => {
      test(
        "a real token: the role from the profile, the address of the auth session lowercased as `verifiedEmail`, and a profile address that can differ",
        async () => {
          const a = await account({
            email: `Live-Mixed-${tag}@Example.test`,
            role: "staff",
            profile: `shown-${tag}@example.test`,
          });
          expect(a.email).toBe(a.email.toLowerCase());
          const s = await login(a.email);

          const context = await guard.authenticate(s.access_token);
          expect(context.userId).toBe(a.id);
          expect(context.role).toBe("staff");
          expect(context.verifiedEmail).toBe(a.email);
          expect(context.email).toBe(`shown-${tag}@example.test`);

          const required = await guard.requireRole(s.access_token, ["staff"]);
          expect(required.userId).toBe(a.id);
          let refused: unknown;
          try {
            await guard.requireRole(s.access_token, ["admin"]);
          } catch (error) {
            refused = error;
          }
          expect(refused).toBeInstanceOf(guard.AuthError);
          expect((refused as { status: number }).status).toBe(403);
        },
        LONG,
      );

      test("no profile is 403, however good the token", async () => {
        const a = await account({ profile: false });
        const s = await login(a.email);
        let thrown: unknown;
        try {
          await guard.authenticate(s.access_token);
        } catch (error) {
          thrown = error;
        }
        expect(thrown).toBeInstanceOf(guard.AuthError);
        expect((thrown as { status: number }).status).toBe(403);
      });

      test("an expired, a garbage and a wrong-key token are all 401 'Invalid or expired session'", async () => {
        const a = await account();
        const expired = mintJwt(stack, {
          sub: a.id,
          role: "authenticated",
          aud: "authenticated",
          email: a.email,
          exp: Math.floor(Date.now() / 1000) - 120,
          session_id: crypto.randomUUID(),
        });
        for (const token of [expired, "garbage", stack.anonKey]) {
          let thrown: unknown;
          try {
            await guard.authenticate(token);
          } catch (error) {
            thrown = error;
          }
          expect(thrown).toBeInstanceOf(guard.AuthError);
          expect({
            status: (thrown as { status: number }).status,
            message: (thrown as Error).message,
          }).toEqual({ status: 401, message: "Invalid or expired session" });
        }
        // GoTrue's own words, which `classifyAuthError` reads as a refusal.
        const asked = await auth().getUser(expired);
        expect(shape(asked.error)).toMatchObject({
          status: 403,
          code: "bad_jwt",
        });
        expect(asked.error?.message).toContain("token is expired");
        expect(session.classifyAuthError(asked.error)).toBe("rejected");
      });

      test("a token whose session was revoked is refused by the Auth server; a context already cached for it lives on for up to 30 s", async () => {
        const a = await account();
        const neverAsked = await login(a.email);
        const cached = await login(a.email);
        expect((await guard.authenticate(cached.access_token)).userId).toBe(
          a.id,
        );

        await adminApi().signOut(neverAsked.access_token, "local");
        await adminApi().signOut(cached.access_token, "local");

        let thrown: unknown;
        try {
          await guard.authenticate(neverAsked.access_token);
        } catch (error) {
          thrown = error;
        }
        expect((thrown as { status: number }).status).toBe(401);
        expect((thrown as Error).message).toBe("Invalid or expired session");
        // The documented bound of the cache (`CACHE_TTL_MS`): by design.
        expect((await guard.authenticate(cached.access_token)).userId).toBe(
          a.id,
        );

        const asked = await auth().getUser(neverAsked.access_token);
        expect(asked.data.user).toBeNull();
        expect(session.classifyAuthError(asked.error)).toBe("rejected");
      });

      test("an expired token argument falls back to the request's own cookie, which is checked against the Auth server like any other", async () => {
        const a = await account();
        const fresh = await login(a.email);
        const expired = mintJwt(stack, {
          sub: a.id,
          role: "authenticated",
          aud: "authenticated",
          exp: Math.floor(Date.now() / 1000) - 120,
        });
        jar.set(cookiesModule.ACCESS_TOKEN_COOKIE, {
          value: fresh.access_token,
        });
        try {
          const context = await guard.authenticate(expired);
          expect(context.userId).toBe(a.id);
          const noArgument = await guard.authenticate(null);
          expect(noArgument.userId).toBe(a.id);
          // A cookie that is not a session of anybody does not become one.
          jar.set(cookiesModule.ACCESS_TOKEN_COOKIE, { value: "garbage" });
          let thrown: unknown;
          try {
            await guard.authenticate(null);
          } catch (error) {
            thrown = error;
          }
          expect((thrown as { status: number }).status).toBe(401);
        } finally {
          jar.clear();
        }
      });
    });

    // -------------------------------------------------------------------------
    // The refresh exchange
    // -------------------------------------------------------------------------

    describe("the refresh exchange", () => {
      const refresh = async (token: string) => {
        const answer = await auth().refreshSession({ refresh_token: token });
        return {
          error: answer.error,
          session: answer.data.session,
          sessionId: answer.data.session
            ? (jwtClaims(answer.data.session.access_token).session_id as string)
            : null,
        };
      };

      test("a refresh rotates the token, keeps the session and answers a fresh access token", async () => {
        const a = await account();
        const s0 = await login(a.email);
        const first = await refresh(s0.refresh_token);
        expect(first.error).toBeNull();
        expect(first.session!.refresh_token).not.toBe(s0.refresh_token);
        expect(first.sessionId).toBe(
          jwtClaims(s0.access_token).session_id as string,
        );
        expect(first.session!.user.id).toBe(a.id);
        expect(first.session!.expires_in).toBe(3600);
      });

      test("the same token used again INSIDE the reuse interval gets the CURRENT pair back, not a new rotation; three at once all get one pair", async () => {
        const a = await account();
        const s0 = await login(a.email);
        const first = await refresh(s0.refresh_token);
        const again = await refresh(s0.refresh_token);
        expect(again.error).toBeNull();
        expect(again.session!.refresh_token).toBe(first.session!.refresh_token);
        expect(again.sessionId).toBe(first.sessionId);

        const b = await account();
        const t0 = await login(b.email);
        const three = await Promise.all([
          refresh(t0.refresh_token),
          refresh(t0.refresh_token),
          refresh(t0.refresh_token),
        ]);
        expect(three.map((one) => one.error)).toEqual([null, null, null]);
        expect(
          new Set(three.map((one) => one.session!.refresh_token)).size,
        ).toBe(1);
      });

      test("refreshSessionOnce: concurrent requests with one token share one exchange and one pair; the answer names the user", async () => {
        const a = await account();
        const s0 = await login(a.email);
        session.resetRefreshShare();
        const results = await Promise.all([
          session.refreshSessionOnce(s0.refresh_token),
          session.refreshSessionOnce(s0.refresh_token),
          session.refreshSessionOnce(s0.refresh_token),
        ]);
        for (const result of results) {
          expect(result.ok).toBe(true);
          if (!result.ok) continue;
          expect(result.user).toEqual({ id: a.id, email: a.email });
          expect(result.refreshToken).toBe(
            (results[0] as { refreshToken: string }).refreshToken,
          );
        }
        const open = await sql.unsafe(
          `SELECT count(*)::int AS n FROM auth.sessions WHERE user_id = '${a.id}'`,
        );
        expect((open[0] as { n: number }).n).toBe(1);
      });

      test(
        "a reuse OUTSIDE the interval: two steps back is 'refresh_token_already_used' (rejected), one step back is still tolerated, and the session itself survives (2.186.0) or ends (2.197.0)",
        async () => {
          const two = await account();
          const one = await account();
          const a0 = await login(two.email);
          const a1 = await refresh(a0.refresh_token);
          const a2 = await refresh(a1.session!.refresh_token);
          const b0 = await login(one.email);
          const b1 = await refresh(b0.refresh_token);

          await sleep(11_500); // GOTRUE_SECURITY_REFRESH_TOKEN_REUSE_INTERVAL = 10

          const twoBack = await refresh(a0.refresh_token);
          expect(twoBack.session).toBeNull();
          expect(shape(twoBack.error)).toMatchObject({
            status: 400,
            code: "refresh_token_already_used",
          });
          expect(session.classifyRefreshError(twoBack.error)).toBe("rejected");
          expect(session.classifyAuthError(twoBack.error)).toBe("rejected");

          // Seen: on GoTrue 2.186.0 such a reuse only refuses the old token and
          // the current one still works; on 2.197.0 (the VPS's image) it revokes
          // the whole session, so the current token is refused too, with the
          // same code. Either way the app's answer is the same: `rejected`,
          // the cookies are cleared and she signs in again.
          const current = await refresh(a2.session!.refresh_token);
          if (current.error) {
            expect(shape(current.error)).toMatchObject({
              status: 400,
              code: "refresh_token_already_used",
            });
            expect(session.classifyRefreshError(current.error)).toBe(
              "rejected",
            );
          } else {
            expect(current.session).not.toBeNull();
          }

          const oneBack = await refresh(b0.refresh_token);
          expect(oneBack.error).toBeNull();
          expect(oneBack.session).not.toBeNull();
          expect(b1.session).not.toBeNull();
        },
        LONG,
      );

      test("a refresh token GoTrue does not know, one that is not even shaped like one, and one of a revoked session: all are 'rejected' and end the session", async () => {
        const unknown = await refresh("abcdefghijkl");
        expect(shape(unknown.error)).toMatchObject({
          status: 400,
          code: "refresh_token_not_found",
        });
        expect(session.classifyRefreshError(unknown.error)).toBe("rejected");

        // Any other length or alphabet: 400 `validation_failed`, and before this
        // test existed the classifier called it `transient`, so a damaged cookie
        // was kept and sent to GoTrue on every navigation for ever.
        for (const damaged of [
          "abcdefghijk",
          "abcdefghijklm",
          "a-b_c.d/e+f=",
          "x",
        ]) {
          const answer = await refresh(damaged);
          expect({ damaged, error: shape(answer.error) }).toMatchObject({
            damaged,
            error: {
              status: 400,
              code: "validation_failed",
              message: "Refresh token is not valid",
            },
          });
          expect(session.classifyRefreshError(answer.error)).toBe("rejected");
        }

        const a = await account();
        const s = await login(a.email);
        await adminApi().signOut(s.access_token, "local");
        const gone = await refresh(s.refresh_token);
        expect(shape(gone.error)).toMatchObject({
          status: 400,
          code: "refresh_token_not_found",
        });
        expect(session.classifyRefreshError(gone.error)).toBe("rejected");
      });

      test("the other ways a session ends all read as 'rejected': the account deleted, the session row gone, the account banned (its existing access token works until it expires on 2.186.0 and is refused at once on 2.197.0)", async () => {
        const deleted = await account();
        const d = await login(deleted.email);
        await adminApi().deleteUser(deleted.id);
        created.delete(deleted.id);
        const afterDelete = await refresh(d.refresh_token);
        expect(shape(afterDelete.error)?.code).toBe("refresh_token_not_found");
        expect(session.classifyRefreshError(afterDelete.error)).toBe(
          "rejected",
        );
        const verify = await auth().getUser(d.access_token);
        expect(shape(verify.error)).toMatchObject({
          status: 403,
          code: "user_not_found",
        });
        expect(session.classifyAuthError(verify.error)).toBe("rejected");
        expect(session.classifyRefreshError(verify.error)).toBe("rejected");

        const rowless = await account();
        const r = await login(rowless.email);
        await sql.unsafe(
          `DELETE FROM auth.sessions WHERE id = '${jwtClaims(r.access_token).session_id as string}'`,
        );
        const noRow = await refresh(r.refresh_token);
        expect(shape(noRow.error)?.code).toBe("refresh_token_not_found");
        expect(session.classifyRefreshError(noRow.error)).toBe("rejected");
        expect(
          session.isSessionGone((await auth().getUser(r.access_token)).error),
        ).toBe(true);

        const banned = await account();
        const b = await login(banned.email);
        await adminApi().updateUserById(banned.id, {
          ban_duration: "1h",
        } as Parameters<ReturnType<typeof adminApi>["updateUserById"]>[1]);
        const refused = await refresh(b.refresh_token);
        expect(shape(refused.error)).toMatchObject({ code: "user_banned" });
        expect(session.classifyRefreshError(refused.error)).toBe("rejected");
        const signIn = await auth().signInWithPassword({
          email: banned.email,
          password: PASSWORD,
        });
        expect(shape(signIn.error)).toMatchObject({ code: "user_banned" });
        // Seen: GoTrue 2.186.0 still answers getUser for a banned account's
        // existing access token until it expires; 2.197.0 (the VPS's image)
        // refuses it at once, 403 `user_banned`. The app is right with both: a
        // refusal is GoTrue's own word, so it is `rejected` (no session).
        const bannedToken = await auth().getUser(b.access_token);
        if (bannedToken.error) {
          expect(shape(bannedToken.error)).toMatchObject({
            status: 403,
            code: "user_banned",
          });
          expect(session.classifyAuthError(bannedToken.error)).toBe("rejected");
        }
      });

      test("refreshSessionOnce and planSessionUpdate: a good token renews, a dead or damaged one clears the cookies, a valid access token changes nothing", async () => {
        const a = await account();
        const s = await login(a.email);
        session.resetRefreshShare();

        const renewed = await session.planSessionUpdate((name) =>
          name === cookiesModule.REFRESH_TOKEN_COOKIE ? s.refresh_token : null,
        );
        expect(renewed.clearSession).toBe(false);
        expect(renewed.tokens?.accessToken).toBeTruthy();
        expect(jwtClaims(renewed.tokens!.accessToken).sub).toBe(a.id);

        const fine = await session.planSessionUpdate((name) =>
          name === cookiesModule.ACCESS_TOKEN_COOKIE
            ? renewed.tokens!.accessToken
            : null,
        );
        expect(fine.tokens).toBeNull();
        expect(fine.clearSession).toBe(false);

        for (const dead of ["abcdefghijkl", "damaged"]) {
          const plan = await session.planSessionUpdate((name) =>
            name === cookiesModule.REFRESH_TOKEN_COOKIE ? dead : null,
          );
          expect({
            dead,
            clear: plan.clearSession,
            tokens: plan.tokens,
          }).toEqual({
            dead,
            clear: true,
            tokens: null,
          });
        }
      });

      test("POST /api/auth/refresh: 200 with both cookies for a good token, 401 and both cleared for a dead or damaged one, 401 with no cookie", async () => {
        const { POST } = await import("@/api/auth/refresh/route");
        const a = await account();
        const s = await login(a.email);
        session.resetRefreshShare();
        const ask = (cookie?: string) =>
          POST(
            new NextRequest("http://127.0.0.1:3000/api/auth/refresh", {
              method: "POST",
              headers: cookie ? { cookie } : {},
            }),
          );

        const good = await ask(`essentia_refresh_token=${s.refresh_token}`);
        expect(good.status).toBe(200);
        const body = (await good.json()) as { accessToken: string };
        expect(jwtClaims(body.accessToken).sub).toBe(a.id);
        const setCookies = good.headers.getSetCookie();
        const access = setCookies.find((c) =>
          c.startsWith("essentia_access_token="),
        );
        const refresh = setCookies.find((c) =>
          c.startsWith("essentia_refresh_token="),
        );
        expect(access).toBeTruthy();
        expect(access).not.toContain("HttpOnly");
        expect(access).toContain("Expires=");
        expect(refresh).toContain("HttpOnly");
        expect(refresh).toContain("Max-Age=604800");

        for (const dead of ["abcdefghijkl", "damaged"]) {
          const answer = await ask(`essentia_refresh_token=${dead}`);
          expect(answer.status).toBe(401);
          expect(await answer.json()).toEqual({ error: "no_session" });
          const cleared = answer.headers.getSetCookie();
          expect(cleared.some((c) => /^essentia_access_token=;/.test(c))).toBe(
            true,
          );
          expect(cleared.some((c) => /^essentia_refresh_token=;/.test(c))).toBe(
            true,
          );
        }

        const none = await ask();
        expect(none.status).toBe(401);
        expect(await none.json()).toEqual({ error: "no_session" });
      });
    });

    // -------------------------------------------------------------------------
    // The admin API
    // -------------------------------------------------------------------------

    describe("the admin API and the public one", () => {
      test("createUser: confirmed on request, and NOT confirmed otherwise whether this stack has autoconfirm on or off", async () => {
        const settings = (await (
          await fetch(`${stack.apiUrl}/auth/v1/settings`, {
            headers: { apikey: stack.serviceKey },
          })
        ).json()) as Record<string, unknown>;
        // The Supabase CLI's stack has autoconfirm ON and the VPS's compose OFF
        // (`ENABLE_EMAIL_AUTOCONFIRM` defaults to false): it does not change
        // what `createUser` does, the admin endpoint decides by `email_confirm`
        // alone, and this test passes with either.
        expect(settings.disable_signup).toBe(true);
        expect(typeof settings.mailer_autoconfirm).toBe("boolean");

        const confirmed = await account();
        const read = await adminApi().getUserById(confirmed.id);
        expect(read.data.user?.email_confirmed_at).toBeTruthy();
        expect(read.data.user?.user_metadata).toMatchObject({ name: "Ana" });
        expect(read.data.user?.app_metadata).toMatchObject({
          provider: "email",
        });

        const unconfirmed = await account({ confirmed: false });
        const second = await adminApi().getUserById(unconfirmed.id);
        expect(second.data.user?.email_confirmed_at).toBeFalsy();

        const taken = await adminApi().createUser({
          email: confirmed.email,
          password: PASSWORD,
          email_confirm: true,
        });
        expect(shape(taken.error)).toMatchObject({
          status: 422,
          code: "email_exists",
        });
        expect(session.classifyAuthError(taken.error)).toBe("exists");
      });

      test("an imported user: its id, its bcrypt hash ($2b$ as Bun makes it, and $2a$) and a confirmed address, then a real sign-in with the old password", async () => {
        const hash = await Bun.password.hash("Imported789", {
          algorithm: "bcrypt",
          cost: 10,
        });
        expect(hash.startsWith("$2b$10$")).toBe(true);

        for (const [label, value] of [
          ["2b", hash],
          ["2a", hash.replace(/^\$2b\$/, "$2a$")],
        ] as const) {
          const id = crypto.randomUUID();
          const email = `live-import-${label}-${tag}@example.test`;
          const made = await adminApi().createUser({
            id,
            email,
            password_hash: value,
            email_confirm: true,
          } as Parameters<ReturnType<typeof adminApi>["createUser"]>[0]);
          expect(made.error).toBeNull();
          created.add(id);
          // GoTrue honours the id: `auth.uid()` of every policy depends on it.
          expect(made.data.user?.id).toBe(id);

          const signed = await auth().signInWithPassword({
            email,
            password: "Imported789",
          });
          expect({ label, error: signed.error }).toEqual({
            label,
            error: null,
          });
          expect(signed.data.user?.id).toBe(id);
          const wrong = await auth().signInWithPassword({
            email,
            password: "Imported78",
          });
          expect(shape(wrong.error)?.code).toBe("invalid_credentials");
        }

        // What the admin API writes beside the user: one `email` identity whose
        // provider id is the user's id.
        const rows = (await sql.unsafe(
          `SELECT i.provider, i.provider_id, i.identity_data->>'email' AS email
           FROM auth.identities i JOIN auth.users u ON u.id = i.user_id
          WHERE u.email = 'live-import-2b-${tag}@example.test'`,
        )) as { provider: string; provider_id: string; email: string }[];
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          provider: "email",
          email: `live-import-2b-${tag}@example.test`,
        });
      });

      test("an import that cannot work answers 500 with no code: a taken id, and a hash that is not bcrypt", async () => {
        const first = await account();
        const hash = await Bun.password.hash("Imported789", {
          algorithm: "bcrypt",
          cost: 10,
        });
        const taken = await adminApi().createUser({
          id: first.id,
          email: `live-import-taken-${tag}@example.test`,
          password_hash: hash,
          email_confirm: true,
        } as Parameters<ReturnType<typeof adminApi>["createUser"]>[0]);
        expect(shape(taken.error)).toMatchObject({ status: 500 });
        expect(taken.error?.message).toBe("Database error creating new user");
        // Nothing about it says "the id is taken" and it reads as retryable.
        expect(session.classifyAuthError(taken.error)).toBe("transient");

        const junk = await adminApi().createUser({
          id: crypto.randomUUID(),
          email: `live-import-junk-${tag}@example.test`,
          password_hash: "not-a-hash",
          email_confirm: true,
        } as Parameters<ReturnType<typeof adminApi>["createUser"]>[0]);
        expect(shape(junk.error)).toMatchObject({ status: 500 });
        expect(session.classifyAuthError(junk.error)).toBe("transient");
      });

      test("the public key cannot sign anybody up, cannot list users, and a user's token cannot either (the health check depends on it)", async () => {
        const signUp = await auth().signUp({
          email: `live-public-${tag}@example.test`,
          password: PASSWORD,
        });
        expect(shape(signUp.error)).toMatchObject({
          status: 422,
          code: "signup_disabled",
        });
        expect(signUp.data.user).toBeNull();

        const viaOtp = await auth().signInWithOtp({
          email: `live-public-otp-${tag}@example.test`,
          options: { shouldCreateUser: true },
        });
        expect(shape(viaOtp.error)).toMatchObject({
          status: 422,
          code: "signup_disabled",
        });

        const a = await account();
        const s = await login(a.email);
        const { createStatelessClient } = await import("@/lib/supabase-client");
        const asAnon = createStatelessClient(stack.anonKey);
        const asUser = createStatelessClient(stack.anonKey, {
          Authorization: `Bearer ${s.access_token}`,
        });
        for (const client of [asAnon, asUser]) {
          const listed = await client.auth.admin.listUsers({
            page: 1,
            perPage: 1,
          });
          if (gateway === "open") {
            // GoTrue itself refuses: the bearer is not the service role's.
            expect(shape(listed.error)).toMatchObject({
              status: 403,
              code: "not_admin",
            });
          } else {
            // The gateway refuses first (the public key is not in the `admin`
            // group): its own body, with no GoTrue code.
            expect(shape(listed.error)).toMatchObject({
              status: 403,
              message: "You cannot consume this service",
            });
            expect(shape(listed.error)?.code).toBeUndefined();
          }
        }
        // The app's own auth client (the service key as `apikey`, the PUBLIC
        // key as bearer) gets past the gateway and is refused by GoTrue,
        // whatever the gateway: it has no administration surface.
        const viaAppClient = authClientModule.createAuthClient() as unknown as {
          admin: {
            listUsers: (p: {
              page: number;
              perPage: number;
            }) => Promise<{ error: unknown }>;
          };
        };
        const refused = await viaAppClient.admin.listUsers({
          page: 1,
          perPage: 1,
        });
        expect(shape(refused.error)).toMatchObject({
          status: 403,
          code: "not_admin",
        });
        const service = await adminApi().listUsers({ page: 1, perPage: 1 });
        expect(service.error).toBeNull();
        expect(service.data.users).toHaveLength(1);
      });

      test("the public key at GoTrue's own endpoints: an OPEN gateway lets it tell which addresses are customers, guess passwords and try codes (KNOWN); a CLOSED one refuses it at the gateway, and the service key the app sends still gets through", async () => {
        const a = await account();
        const stranger = `live-stranger-${tag}@example.test`;
        const wrong = { type: "recovery", email: a.email, token: "000000" };
        const send = async (
          apikey: string | null,
          method: "GET" | "POST",
          path: string,
          body?: unknown,
          bearer?: string,
        ) => {
          const headers: Record<string, string> = {};
          if (apikey) headers.apikey = apikey;
          headers.Authorization = `Bearer ${bearer ?? apikey ?? stack.anonKey}`;
          if (body) headers["content-type"] = "application/json";
          const answer = await fetch(`${stack.apiUrl}${path}`, {
            method,
            headers,
            body: body ? JSON.stringify(body) : undefined,
          });
          const text = await answer.text();
          let parsed: Record<string, unknown> | null = null;
          try {
            parsed = JSON.parse(text) as Record<string, unknown>;
          } catch {
            parsed = null;
          }
          return { status: answer.status, body: parsed };
        };
        const user = await login(a.email);
        const requests: {
          name: string;
          method: "GET" | "POST";
          path: string;
          body?: unknown;
          bearer?: string;
        }[] = [
          { name: "settings", method: "GET", path: "/auth/v1/settings" },
          {
            name: "password grant",
            method: "POST",
            path: "/auth/v1/token?grant_type=password",
            body: { email: a.email, password: PASSWORD },
          },
          {
            name: "signup",
            method: "POST",
            path: "/auth/v1/signup",
            body: { email: stranger, password: PASSWORD },
          },
          {
            name: "recover (account)",
            method: "POST",
            path: "/auth/v1/recover",
            body: { email: a.email },
          },
          {
            name: "recover (stranger)",
            method: "POST",
            path: "/auth/v1/recover",
            body: { email: stranger },
          },
          {
            name: "magiclink (account)",
            method: "POST",
            path: "/auth/v1/magiclink",
            body: { email: a.email },
          },
          {
            name: "magiclink (stranger)",
            method: "POST",
            path: "/auth/v1/magiclink",
            body: { email: stranger },
          },
          {
            name: "otp (account)",
            method: "POST",
            path: "/auth/v1/otp",
            body: { email: a.email },
          },
          {
            name: "user",
            method: "GET",
            path: "/auth/v1/user",
            bearer: user.access_token,
          },
          {
            name: "verify (a wrong code)",
            method: "POST",
            path: "/auth/v1/verify",
            body: wrong,
          },
        ];

        if (gateway === "open") {
          const asPublic = (r: (typeof requests)[number]) =>
            send(stack.anonKey, r.method, r.path, r.body, r.bearer);
          const byName = Object.fromEntries(requests.map((r) => [r.name, r]));
          const status = async (name: string) =>
            (await asPublic(byName[name]!)).status;
          // KNOWN: the mail endpoints answer differently for an address with
          // an account and for one without. On GoTrue 2.186.0 `/recover` says
          // 500 (no SMTP) for an account and 200 for a stranger; on 2.197.0 (the
          // VPS's image) it says 200 to both, but `/magiclink` and `/otp` still
          // tell them apart: an account gets 500 or 429 (the per-address send
          // limit), a stranger 422 `signup_disabled`.
          expect([200, 429, 500]).toContain(await status("recover (account)"));
          expect(await status("recover (stranger)")).toBe(200);
          const magicAccount = await status("magiclink (account)");
          expect([429, 500]).toContain(magicAccount);
          expect(await status("magiclink (stranger)")).toBe(422);
          // And the password grant is open to the public key: GoTrue's own
          // rate limit is the only counter in front of it.
          expect(await status("password grant")).toBe(200);
          expect(await status("settings")).toBe(200);
          expect(await status("user")).toBe(200);
          // A code can be tried with the public key and no attempt limit of the
          // web in front of it.
          const tried = await asPublic(byName["verify (a wrong code)"]!);
          expect(tried.status).toBe(403);
          expect(tried.body?.error_code).toBe("otp_expired");
        } else {
          for (const r of requests) {
            const refused = await send(
              stack.anonKey,
              r.method,
              r.path,
              r.body,
              r.bearer,
            );
            // The gateway's own refusal: its body, not GoTrue's (no `code`).
            // Kong 3.9 adds a `request_id` to it, Kong 2.8 did not: match, not equal.
            expect({ r: r.name, status: refused.status }).toEqual({
              r: r.name,
              status: 403,
            });
            expect(refused.body).toMatchObject({
              message: "You cannot consume this service",
            });
            expect(refused.body?.error_code).toBeUndefined();
            // With no key at all it is the gateway's too, and a different one.
            const none = await send(null, r.method, r.path, r.body, r.bearer);
            expect({ r: r.name, status: none.status }).toEqual({
              r: r.name,
              status: 401,
            });
            expect(none.body).toMatchObject({
              message: "No API key found in request",
            });
            expect(none.body?.error_code).toBeUndefined();
          }
        }

        // With the service key as the apikey (what the app sends) GoTrue
        // answers itself, in either mode, and the answers are the ones the
        // site's classifiers were written for.
        const asService = (name: string) => {
          const r = requests.find((q) => q.name === name)!;
          return send(stack.serviceKey, r.method, r.path, r.body, r.bearer);
        };
        // The bearer stays the PUBLIC key unless the request carries a user's.
        const publicBearer = async (name: string) => {
          const r = requests.find((q) => q.name === name)!;
          return send(
            stack.serviceKey,
            r.method,
            r.path,
            r.body,
            r.bearer ?? stack.anonKey,
          );
        };
        expect((await publicBearer("password grant")).status).toBe(200);
        expect((await publicBearer("user")).status).toBe(200);
        expect([200, 429, 500]).toContain(
          (await publicBearer("recover (account)")).status,
        );
        expect((await publicBearer("recover (stranger)")).status).toBe(200);
        expect((await publicBearer("signup")).body?.error_code).toBe(
          "signup_disabled",
        );
        const code = await asService("verify (a wrong code)");
        expect(code.status).toBe(403);
        expect(code.body?.error_code).toBe("otp_expired");
      });

      test("an app that still sends the PUBLIC key as the apikey (an older build, a rollback, a preview of an older commit): in an open gateway it works, in a closed one it is locked out, and says so as a failure that is neither a wrong password nor a dead session", async () => {
        const a = await account();
        const { createStatelessClient } = await import("@/lib/supabase-client");
        const old = () => createStatelessClient(stack.anonKey).auth;
        const signIn = await old().signInWithPassword({
          email: a.email,
          password: PASSWORD,
        });
        if (gateway === "open") {
          expect(signIn.error).toBeNull();
          return;
        }
        expect(signIn.data.session).toBeNull();
        expect(shape(signIn.error)).toMatchObject({
          status: 403,
          message: "You cannot consume this service",
        });
        expect(shape(signIn.error)?.code).toBeUndefined();
        // A code-less 403 is what a gateway says, never GoTrue: it is no wrong
        // password and no wrong code, so it spends no attempt of the account
        // (only `invalid_credentials` and a coded refusal do) and the screen
        // says it could not check.
        expect(session.classifyAuthError(signIn.error)).toBe("transient");
        const code = await old().verifyOtp({
          email: a.email,
          token: "000000",
          type: "recovery",
        });
        expect(shape(code.error)).toMatchObject({
          status: 403,
          message: "You cannot consume this service",
        });
        expect(shape(code.error)?.code).toBeUndefined();
        expect(session.classifyAuthError(code.error)).toBe("transient");

        const s = await login(a.email);
        const refreshed = await old().refreshSession({
          refresh_token: s.refresh_token,
        });
        expect(shape(refreshed.error)).toMatchObject({ status: 403 });
        // And a refusal of the gateway never ends anybody's session: the
        // cookies stay (`classifyRefreshError`: a 403 with no code is what a
        // gateway says).
        expect(session.classifyRefreshError(refreshed.error)).toBe("transient");

        const asked = await old().getUser(s.access_token);
        expect(asked.data.user).toBeNull();
        expect(shape(asked.error)).toMatchObject({ status: 403 });
        // The app's CURRENT client, the same call, works: the service key is
        // the one the gateway admits.
        const current = await auth().getUser(s.access_token);
        expect(current.data.user?.id).toBe(a.id);
      });

      test("a password change through the admin API ends EVERY session of the account (GoTrue 2.186); a metadata or e-mail change ends none", async () => {
        const a = await account();
        const s1 = await login(a.email);
        const s2 = await login(a.email);

        const meta = await adminApi().updateUserById(a.id, {
          user_metadata: { name: "Changed" },
        });
        expect(meta.error).toBeNull();
        expect((await auth().getUser(s1.access_token)).data.user?.id).toBe(
          a.id,
        );

        const newEmail = `live-moved-${tag}-${counter}@example.test`;
        const moved = await adminApi().updateUserById(a.id, {
          email: newEmail,
          email_confirm: true,
        });
        expect(moved.error).toBeNull();
        const afterMove = await auth().getUser(s1.access_token);
        expect(afterMove.data.user?.email).toBe(newEmail);
        // The token still SAYS the old address: `verifiedEmail` comes from the
        // Auth server's answer, never from the claim.
        expect(jwtClaims(s1.access_token).email).toBe(a.email);
        const withNew = await auth().signInWithPassword({
          email: newEmail,
          password: PASSWORD,
        });
        expect(withNew.error).toBeNull();
        const withOld = await auth().signInWithPassword({
          email: a.email,
          password: PASSWORD,
        });
        expect(shape(withOld.error)?.code).toBe("invalid_credentials");

        const changed = await adminApi().updateUserById(a.id, {
          password: "Another789",
        });
        expect(changed.error).toBeNull();
        for (const s of [s1, s2]) {
          const dead = await auth().getUser(s.access_token);
          expect(dead.data.user).toBeNull();
          expect(session.classifyAuthError(dead.error)).toBe("rejected");
          const refreshed = await auth().refreshSession({
            refresh_token: s.refresh_token,
          });
          expect(shape(refreshed.error)).toMatchObject({
            code: "refresh_token_not_found",
          });
          expect(session.classifyRefreshError(refreshed.error)).toBe(
            "rejected",
          );
        }
        const open = await sql.unsafe(
          `SELECT count(*)::int AS n FROM auth.sessions WHERE user_id = '${a.id}'`,
        );
        expect((open[0] as { n: number }).n).toBe(0);

        const old = await auth().signInWithPassword({
          email: newEmail,
          password: PASSWORD,
        });
        expect(shape(old.error)?.code).toBe("invalid_credentials");
        const fresh = await auth().signInWithPassword({
          email: newEmail,
          password: "Another789",
        });
        expect(fresh.error).toBeNull();
      });

      test("the minimum password length is 6 on an UPDATE (weak_password, 422), and on createUser only from GoTrue 2.197.0; an address already taken is a bare 500", async () => {
        const a = await account();
        const b = await account();
        const short = await adminApi().updateUserById(a.id, {
          password: "12345",
        });
        expect(shape(short.error)).toMatchObject({
          status: 422,
          code: "weak_password",
        });
        const ok = await adminApi().updateUserById(a.id, {
          password: "123456",
        });
        expect(ok.error).toBeNull();

        // Seen: GoTrue 2.186.0's `createUser` does not apply the minimum (the
        // app's forms do: `signUpSchema`, `setUserPassword`); 2.197.0, the VPS's
        // image, does (422 `weak_password`). Nothing of the app depends on
        // either: the forms ask for 8 characters and the importer sends a hash.
        const tiny = await adminApi().createUser({
          email: `live-tiny-${tag}@example.test`,
          password: "12345",
          email_confirm: true,
        });
        if (tiny.error) {
          expect(shape(tiny.error)).toMatchObject({
            status: 422,
            code: "weak_password",
          });
        }
        if (tiny.data.user) created.add(tiny.data.user.id);

        const clash = await adminApi().updateUserById(a.id, {
          email: b.email,
          email_confirm: true,
        });
        expect(shape(clash.error)).toMatchObject({
          status: 500,
          message: "Error updating user",
        });
      });

      test("admin signOut: 'local' ends one session and leaves the others, 'global' ends all, and an expired token cannot name a session (403 bad_jwt)", async () => {
        const a = await account();
        const s1 = await login(a.email);
        const s2 = await login(a.email);
        const s3 = await login(a.email);

        expect(
          (await adminApi().signOut(s1.access_token, "local")).error,
        ).toBeNull();
        expect((await auth().getUser(s1.access_token)).data.user).toBeNull();
        expect((await auth().getUser(s2.access_token)).data.user?.id).toBe(
          a.id,
        );

        const again = await adminApi().signOut(s1.access_token, "local");
        expect(session.isSessionGone(again.error)).toBe(true);

        expect(
          (await adminApi().signOut(s2.access_token, "global")).error,
        ).toBeNull();
        expect((await auth().getUser(s3.access_token)).data.user).toBeNull();

        const expired = mintJwt(stack, {
          sub: a.id,
          role: "authenticated",
          aud: "authenticated",
          exp: Math.floor(Date.now() / 1000) - 60,
          session_id: crypto.randomUUID(),
        });
        const refused = await adminApi().signOut(expired, "local");
        expect(shape(refused.error)).toMatchObject({
          status: 403,
          code: "bad_jwt",
        });
      });
    });

    // -------------------------------------------------------------------------
    // The importer's two modes
    // -------------------------------------------------------------------------

    describe("scripts/supabase-migration/import-users-lib against a real GoTrue", () => {
      test(
        "API mode: the user is created with her id and confirmed, a second run finds her, and she signs in with her old password; SQL mode: the same, and GoTrue can then read, list, recover, update and refresh her",
        async () => {
          const { importViaApi, userSql } =
            await import("../../scripts/supabase-migration/import-users-lib");
          type SourceUser = Parameters<typeof userSql>[0];
          const hash = await Bun.password.hash("Imported789", {
            algorithm: "bcrypt",
            cost: 10,
          });
          const make = (label: string, extra: Partial<SourceUser> = {}) =>
            ({
              id: crypto.randomUUID(),
              email: `live-importer-${label}-${tag}@example.test`,
              passwordHash: hash,
              emailVerified: true,
              metadata: { name: `Imp ${label}`, full_name: `Imp ${label}` },
              createdAt: "2026-05-01T10:00:00.000Z",
              isAnonymous: false,
              ...extra,
            }) satisfies SourceUser;

          const viaApi = make("api");
          const entry = { user: viaApi, via: "api" } as Parameters<
            typeof importViaApi
          >[3][number];
          const first = await importViaApi(
            ((url, init) =>
              fetch(url, init as unknown as RequestInit)) as Parameters<
              typeof importViaApi
            >[0],
            stack.apiUrl,
            stack.serviceKey,
            [entry],
          );
          created.add(viaApi.id);
          expect(first).toEqual({
            created: [viaApi.id],
            existing: [],
            failed: [],
          });
          const second = await importViaApi(
            ((url, init) =>
              fetch(url, init as unknown as RequestInit)) as Parameters<
              typeof importViaApi
            >[0],
            stack.apiUrl,
            stack.serviceKey,
            [entry],
          );
          expect(second).toEqual({
            created: [],
            existing: [viaApi.id],
            failed: [],
          });
          expect(
            (
              await auth().signInWithPassword({
                email: viaApi.email!,
                password: "Imported789",
              })
            ).error,
          ).toBeNull();

          const viaSql = make("sql");
          const noHash = make("nohash", { passwordHash: null });
          const unverified = make("unverified", { emailVerified: false });
          await sql.begin(async (tx) => {
            for (const user of [viaSql, noHash, unverified]) {
              for (const statement of userSql(user)) await tx.unsafe(statement);
            }
          });
          for (const user of [viaSql, noHash, unverified]) created.add(user.id);

          const signed = await auth().signInWithPassword({
            email: viaSql.email!,
            password: "Imported789",
          });
          expect(signed.error).toBeNull();
          expect(signed.data.user?.id).toBe(viaSql.id);
          const read = await adminApi().getUserById(viaSql.id);
          expect(read.data.user?.email_confirmed_at).toBeTruthy();
          // The creation date survives on this path (and not on the API's).
          expect(read.data.user?.created_at).toBe("2026-05-01T10:00:00Z");
          expect(read.data.user?.identities).toHaveLength(1);
          expect(
            (await adminApi().listUsers({ page: 1, perPage: 100 })).error,
          ).toBeNull();
          expect(
            (
              await adminApi().generateLink({
                type: "recovery",
                email: viaSql.email!,
              })
            ).error,
          ).toBeNull();
          expect(
            (
              await adminApi().updateUserById(viaSql.id, {
                password: "NewSecret456",
              })
            ).error,
          ).toBeNull();
          const again = await auth().signInWithPassword({
            email: viaSql.email!,
            password: "NewSecret456",
          });
          expect(again.error).toBeNull();
          const refreshed = await auth().refreshSession({
            refresh_token: again.data.session!.refresh_token,
          });
          expect(refreshed.error).toBeNull();

          // No hash: the account exists and nobody can sign in with a password.
          const empty = await auth().signInWithPassword({
            email: noHash.email!,
            password: "x",
          });
          expect(shape(empty.error)?.code).toBe("invalid_credentials");
          // SQL mode confirms an address the source had not (the plan says the
          // importer confirms them all).
          const pending = await adminApi().getUserById(unverified.id);
          expect(pending.data.user?.email_confirmed_at).toBeTruthy();
        },
        LONG,
      );
    });

    // -------------------------------------------------------------------------
    // Account codes
    // -------------------------------------------------------------------------

    describe("the six-digit codes", () => {
      test("generateLink gives email_otp with no SMTP configured, six digits, and sends nothing", async () => {
        const a = await account();
        const recovery = await adminApi().generateLink({
          type: "recovery",
          email: a.email,
        });
        expect(recovery.error).toBeNull();
        expect(recovery.data.properties?.email_otp).toMatch(/^\d{6}$/);
        expect(recovery.data.properties?.verification_type).toBe("recovery");
        expect(recovery.data.properties?.hashed_token).toBeTruthy();

        const magic = await adminApi().generateLink({
          type: "magiclink",
          email: a.email,
        });
        expect(magic.data.properties?.email_otp).toMatch(/^\d{6}$/);
        expect(magic.data.properties?.verification_type).toBe("magiclink");
      });

      test("an address with no account: a recovery link is 404 user_not_found and creates nothing; a MAGIC link creates an unconfirmed account (so the verification flow must never ask for one without a gate)", async () => {
        const stranger = `live-nobody-${tag}@example.test`;
        const recovery = await adminApi().generateLink({
          type: "recovery",
          email: stranger,
        });
        expect(shape(recovery.error)).toMatchObject({
          status: 404,
          code: "user_not_found",
        });
        expect(session.classifyAuthError(recovery.error)).toBe("rejected");

        const magicAddress = `live-nobody-magic-${tag}@example.test`;
        const magic = await adminApi().generateLink({
          type: "magiclink",
          email: magicAddress,
        });
        expect(magic.error).toBeNull();
        expect(magic.data.properties?.verification_type).toBe("signup");
        if (magic.data.user) created.add(magic.data.user.id);
        const rows = (await sql.unsafe(
          `SELECT email_confirmed_at IS NULL AS unconfirmed FROM auth.users WHERE email = '${magicAddress}'`,
        )) as { unconfirmed: boolean }[];
        expect(rows).toEqual([{ unconfirmed: true }]);

        // The app's own senders never reach that call for a stranger.
        sent.length = 0;
        await mail.sendAccountCode("reset", stranger);
        const strangerVerify = `live-nobody-verify-${tag}@example.test`;
        await mail.sendAccountCode("verify", strangerVerify);
        expect(sent).toEqual([]);
        const made = (await sql.unsafe(
          `SELECT count(*)::int AS n FROM auth.users WHERE email IN ('${stranger}', '${strangerVerify}')`,
        )) as { n: number }[];
        expect(made[0]!.n).toBe(0);
      });

      test(
        "reset: sendAccountCode emails six digits, resetPassword checks them with verifyOtp, sets the password and ends the sessions; the code works once",
        async () => {
          const a = await account();
          const old = await login(a.email);
          sent.length = 0;
          await mail.sendAccountCode("reset", a.email);
          expect(sent).toHaveLength(1);
          expect(sent[0]!.to).toBe(a.email);
          const code = lastCode(a.email);
          expect(code).toMatch(/^\d{6}$/);

          const wrong = await actions.resetPassword(
            a.email,
            "000000",
            "NewSecret456",
          );
          expect(wrong).toMatchObject({
            ok: false,
            error: { code: "bad_code" },
          });

          const result = await actions.resetPassword(
            a.email,
            code,
            "NewSecret456",
          );
          expect(result).toEqual({ ok: true, error: null });
          expect(jar.size).toBe(0);

          expect(
            shape((await auth().getUser(old.access_token)).error),
          ).not.toBeNull();
          const gone = await auth().refreshSession({
            refresh_token: old.refresh_token,
          });
          expect(shape(gone.error)?.code).toBe("refresh_token_not_found");
          expect(
            (
              await auth().signInWithPassword({
                email: a.email,
                password: PASSWORD,
              })
            ).error,
          ).not.toBeNull();
          expect(
            (
              await auth().signInWithPassword({
                email: a.email,
                password: "NewSecret456",
              })
            ).error,
          ).toBeNull();

          const reused = await actions.resetPassword(
            a.email,
            code,
            "Third78901",
          );
          expect(reused).toMatchObject({
            ok: false,
            error: { code: "bad_code" },
          });
        },
        LONG,
      );

      test(
        "a new code invalidates the one before it, and a code is tied to the password it was issued for",
        async () => {
          const a = await account();
          sent.length = 0;
          await mail.sendAccountCode("reset", a.email);
          const first = lastCode(a.email);
          await sleep(1_100);
          await mail.sendAccountCode("reset", a.email);
          const second = lastCode(a.email);
          expect(second).not.toBe(first);
          const outcome = await auth().verifyOtp({
            email: a.email,
            token: first,
            type: "recovery",
          });
          expect(shape(outcome.error)).toMatchObject({
            status: 403,
            code: "otp_expired",
          });
          expect(session.classifyAuthError(outcome.error)).toBe("rejected");

          await adminApi().updateUserById(a.id, { password: "Changed1234" });
          const afterChange = await auth().verifyOtp({
            email: a.email,
            token: second,
            type: "recovery",
          });
          expect(shape(afterChange.error)?.code).toBe("otp_expired");
        },
        LONG,
      );

      test(
        "verification: a code is issued only for an UNCONFIRMED account, signs her in when typed, and a reset code typed into the verification form is refused even though GoTrue itself would take it",
        async () => {
          const confirmed = await account();
          const pending = await account({ confirmed: false });

          sent.length = 0;
          await mail.sendAccountCode("verify", confirmed.email);
          expect(sent).toEqual([]);

          await mail.sendAccountCode("verify", pending.email);
          expect(sent).toHaveLength(1);
          const code = lastCode(pending.email);
          expect(code).toMatch(/^\d{6}$/);

          // The gate: a recovery code of a CONFIRMED account verifies through
          // `type: "email"` on GoTrue and returns a session.
          const recovery = await adminApi().generateLink({
            type: "recovery",
            email: confirmed.email,
          });
          const direct = await auth().verifyOtp({
            email: confirmed.email,
            token: recovery.data.properties!.email_otp,
            type: "email",
          });
          expect(direct.error).toBeNull();
          expect(direct.data.session).not.toBeNull();
          // ...and the form refuses it as it would any wrong code.
          const again = await adminApi().generateLink({
            type: "recovery",
            email: confirmed.email,
          });
          const viaForm = await actions.verifyEmail(
            confirmed.email,
            again.data.properties!.email_otp,
          );
          expect(viaForm).toMatchObject({
            user: null,
            error: { code: "bad_code" },
          });
          expect(jar.size).toBe(0);

          const verified = await actions.verifyEmail(pending.email, code);
          expect(verified.error).toBeNull();
          expect(verified.user?.id).toBe(pending.id);
          expect(
            jar.get(cookiesModule.ACCESS_TOKEN_COOKIE)?.value,
          ).toBeTruthy();
          expect(
            jar.get(cookiesModule.REFRESH_TOKEN_COOKIE)?.value,
          ).toBeTruthy();
          const read = await adminApi().getUserById(pending.id);
          expect(read.data.user?.email_confirmed_at).toBeTruthy();
          jar.clear();
        },
        LONG,
      );
    });

    // -------------------------------------------------------------------------
    // The actions, whole
    // -------------------------------------------------------------------------

    describe("the Server Actions, on a real GoTrue and a real profiles table", () => {
      test(
        "signUp: the account is created confirmed, the profile written, the session cookies set; a second sign-up is email_taken; a short password never reaches GoTrue",
        async () => {
          jar.clear();
          const email = `Live-SignUp-${tag}@Example.test`;
          const result = await actions.signUp(
            email,
            "Secret1234",
            "Ana Pérez",
            true,
          );
          expect(result.error).toBeNull();
          expect(result.user?.email).toBe(email.toLowerCase());
          expect(result.user?.name).toBe("Ana Pérez");
          created.add(result.user!.id);

          const read = await adminApi().getUserById(result.user!.id);
          expect(read.data.user?.email_confirmed_at).toBeTruthy();
          const profile = await admin
            .getAdminClient()
            .database.from("profiles")
            .select("role, email, full_name, newsletter_subscribed")
            .eq("id", result.user!.id)
            .single();
          expect(profile.data).toEqual({
            role: "contact",
            email: email.toLowerCase(),
            full_name: "Ana Pérez",
            newsletter_subscribed: true,
          });
          const access = jar.get(cookiesModule.ACCESS_TOKEN_COOKIE);
          const refresh = jar.get(cookiesModule.REFRESH_TOKEN_COOKIE);
          expect(jwtClaims(access!.value).sub).toBe(result.user!.id);
          expect(refresh!.value).toMatch(/^[A-Za-z0-9]{12}$/);
          expect(refresh!.options).toMatchObject({ httpOnly: true, path: "/" });
          jar.clear();

          const twice = await actions.signUp(email, "Secret1234", "Ana", false);
          expect(twice).toMatchObject({
            user: null,
            error: { code: "email_taken" },
          });
          const short = await actions.signUp(
            `live-short-${tag}@example.test`,
            "short",
            "Ana",
          );
          expect(short).toMatchObject({
            user: null,
            error: { code: "invalid" },
          });
          const rows = (await sql.unsafe(
            `SELECT count(*)::int AS n FROM auth.users WHERE email = 'live-short-${tag}@example.test'`,
          )) as { n: number }[];
          expect(rows[0]!.n).toBe(0);
          expect(jar.size).toBe(0);
        },
        LONG,
      );

      test(
        "signUp whose profile cannot be written takes the account back and says it failed",
        async () => {
          const email = `live-orphan-${tag}@example.test`;
          await sql.unsafe(`
        CREATE OR REPLACE FUNCTION public.live_refuse_profile() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.email = '${email}' THEN RAISE EXCEPTION 'live: no profile for you'; END IF;
          RETURN NEW;
        END $$;
        CREATE TRIGGER live_refuse_profile BEFORE INSERT ON public.profiles
          FOR EACH ROW EXECUTE FUNCTION public.live_refuse_profile();
      `);
          try {
            const errors: unknown[][] = [];
            const realError = console.error;
            console.error = (...args: unknown[]) => void errors.push(args);
            let result;
            try {
              result = await actions.signUp(email, "Secret1234", "Ana", false);
            } finally {
              console.error = realError;
            }
            expect(result).toMatchObject({
              user: null,
              error: { code: "generic" },
            });
            const rows = (await sql.unsafe(
              `SELECT count(*)::int AS n FROM auth.users WHERE email = '${email}'`,
            )) as { n: number }[];
            expect(rows[0]!.n).toBe(0);
            expect(jar.size).toBe(0);
            expect(errors.length).toBeGreaterThan(0);
          } finally {
            await sql.unsafe(`
          DROP TRIGGER IF EXISTS live_refuse_profile ON public.profiles;
          DROP FUNCTION IF EXISTS public.live_refuse_profile();
        `);
          }
        },
        LONG,
      );

      test("signInWithPassword: the role and the cookies on success; a wrong password counts; an unconfirmed address is 'unverified' and spends nothing; the address is normalised", async () => {
        jar.clear();
        const a = await account({ role: "staff" });
        const pending = await account({ confirmed: false });

        const ok = await actions.signInWithPassword(
          `  ${a.email.toUpperCase()} `,
          PASSWORD,
        );
        expect(ok.error).toBeNull();
        expect(ok.role).toBe("staff");
        expect(ok.user?.id).toBe(a.id);
        expect(ok.user?.name).toBe("Ana");
        expect(
          jwtClaims(jar.get(cookiesModule.ACCESS_TOKEN_COOKIE)!.value).sub,
        ).toBe(a.id);
        jar.clear();

        const bad = await actions.signInWithPassword(a.email, "wrong-wrong");
        expect(bad).toMatchObject({
          user: null,
          error: { code: "bad_credentials", remaining: 4 },
        });
        expect(jar.size).toBe(0);

        const unknown = await actions.signInWithPassword(
          `live-ghost-${tag}@example.test`,
          "wrong-wrong",
        );
        expect(unknown).toMatchObject({ error: { code: "bad_credentials" } });

        const unverified = await actions.signInWithPassword(
          pending.email,
          PASSWORD,
        );
        expect(unverified).toMatchObject({
          user: null,
          error: { code: "unverified" },
        });
      });

      test(
        "getSessionUser and signOut: who is signed in comes from the Auth server; signing out revokes THIS session there, whichever cookie is left",
        async () => {
          jar.clear();
          const a = await account();
          const other = await login(a.email);
          const s = await login(a.email);
          jar.set(cookiesModule.ACCESS_TOKEN_COOKIE, { value: s.access_token });
          jar.set(cookiesModule.REFRESH_TOKEN_COOKIE, {
            value: s.refresh_token,
          });

          const me = await actions.getSessionUser();
          expect(me.user).toMatchObject({
            id: a.id,
            email: a.email,
            name: "Ana",
          });
          expect(me.role).toBe("client");
          expect(me.preferredLanguage).toBe("es");

          expect(await actions.signOut()).toEqual({ ok: true });
          expect(jar.size).toBe(0);
          expect((await auth().getUser(s.access_token)).data.user).toBeNull();
          const dead = await auth().refreshSession({
            refresh_token: s.refresh_token,
          });
          expect(shape(dead.error)?.code).toBe("refresh_token_not_found");
          // The person's other device is still signed in.
          expect((await auth().getUser(other.access_token)).data.user?.id).toBe(
            a.id,
          );

          expect((await actions.getSessionUser()).user).toBeNull();

          // Only the refresh cookie left (the access cookie expired): it is
          // exchanged first, and THAT token revokes the session.
          const t = await login(a.email);
          jar.set(cookiesModule.REFRESH_TOKEN_COOKIE, {
            value: t.refresh_token,
          });
          session.resetRefreshShare();
          expect(await actions.signOut()).toEqual({ ok: true });
          const dead2 = await auth().refreshSession({
            refresh_token: t.refresh_token,
          });
          expect(session.classifyRefreshError(dead2.error)).toBe("rejected");
          expect(jar.size).toBe(0);
        },
        LONG,
      );

      test(
        "setUserPassword on her OWN account keeps her signed in (the password change ends every session, so she is signed in again with the new one) and signs every other device out",
        async () => {
          const { setUserPassword } =
            await import("@/actions/set-user-password");
          jar.clear();
          const a = await account({ role: "client" });
          const here = await login(a.email);
          const elsewhere = await login(a.email);

          const result = await setUserPassword(
            here.access_token,
            a.id,
            "Brand-new-pass1",
          );
          expect(result).toEqual({ error: null });

          const cookie = jar.get(cookiesModule.ACCESS_TOKEN_COOKIE)?.value;
          expect(cookie).toBeTruthy();
          expect(cookie).not.toBe(here.access_token);
          const me = await auth().getUser(cookie!);
          expect(me.data.user?.id).toBe(a.id);
          expect(jar.get(cookiesModule.REFRESH_TOKEN_COOKIE)?.value).toMatch(
            /^[A-Za-z0-9]{12}$/,
          );
          expect(
            (await auth().getUser(here.access_token)).data.user,
          ).toBeNull();
          expect(
            (await auth().getUser(elsewhere.access_token)).data.user,
          ).toBeNull();
          jar.clear();
        },
        LONG,
      );

      test(
        "an administrator's calls through requireRole: createUserAccount and updateUserProfile (the address) on a real token",
        async () => {
          jar.clear();
          const boss = await account({ role: "admin" });
          const s = await login(boss.email);
          const { createUserAccount } =
            await import("@/actions/create-user-account");
          const { updateUserProfile } =
            await import("@/actions/update-user-profile");

          const email = `live-created-${tag}@example.test`;
          const made = await createUserAccount(
            s.access_token,
            ` ${email.toUpperCase()} `,
            "Secret1234",
            "Bea Live",
          );
          expect(made.error).toBeNull();
          created.add(made.userId!);
          const read = await adminApi().getUserById(made.userId!);
          expect(read.data.user?.email).toBe(email);
          expect(read.data.user?.email_confirmed_at).toBeTruthy();

          const denied = await createUserAccount(
            null,
            "x@example.test",
            "Secret1234",
            "X",
          );
          expect(denied).toEqual({
            userId: null,
            error: "Authentication required",
          });

          await admin
            .getAdminClient()
            .database.from("profiles")
            .insert([{ id: made.userId, role: "staff", email }]);
          const moved = `live-created-moved-${tag}@example.test`;
          const changed = await updateUserProfile(s.access_token, {
            userId: made.userId!,
            email: moved,
            currentEmail: email,
            firstName: "Bea",
            lastName: "Live",
            phone: "",
            gender: null,
            preferredLanguage: "es",
            role: "staff",
          } as never);
          expect(changed).toEqual({ error: null });
          const after = await adminApi().getUserById(made.userId!);
          expect(after.data.user?.email).toBe(moved);
          const signed = await auth().signInWithPassword({
            email: moved,
            password: "Secret1234",
          });
          expect(signed.error).toBeNull();
        },
        LONG,
      );
    });
  },
);
