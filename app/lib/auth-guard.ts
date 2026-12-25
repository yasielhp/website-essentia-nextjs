import { cookies } from "next/headers";
import { getAdminClient } from "@/lib/insforge-admin";
import { createAuthClient } from "@/lib/auth-client";
import { classifyAuthError, withTimeout } from "@/lib/auth-session";
import { ACCESS_TOKEN_COOKIE, isTokenExpiring } from "@/lib/session-cookies";
import { VerifiedCaller } from "@/lib/verified-caller";
import type { UserRole } from "@/types";

/**
 * Server-side authentication and authorisation.
 *
 * Why a bearer token argument and not just the cookie: privileged Server
 * Actions and Route Handlers receive the caller's access token explicitly
 * (the browser reads it from its own cookie, `getAccessToken()`), and this
 * function validates it against Supabase Auth: `auth.getUser(token)` asks the
 * Auth server, so a revoked session or a deleted user fails here exactly as it
 * would for the database, and nothing is trusted from the token's own claims.
 *
 * The access cookie vanishes when its token expires (an hour of idling), and
 * then the browser has no token to hand over. The request still carries the
 * httpOnly refresh cookie, and `proxy.ts` has already exchanged it for THIS
 * request (the new access cookie is what `cookies()` returns here), so a
 * missing token falls back to the request's own access cookie. It is checked
 * against the Auth server like any other token: with no session at all there
 * is no cookie and the call still fails. Route Handlers (`requireApiRole`)
 * keep requiring the `Authorization` header: a cookie sent by the browser on
 * its own would make a state-changing GET a cross-site request.
 *
 * Server Actions are public HTTP endpoints. Any action that uses the service
 * key MUST call `requireRole()` before touching data.
 */

export class AuthError extends Error {
  readonly status: number;

  constructor(message: string, status: 401 | 403) {
    super(message);
    this.name = "AuthError";
    this.status = status;
  }
}

export type AuthContext = {
  userId: string;
  /**
   * The address to show or write to: the profile's, else the session's. NOT
   * proof of who the caller is. A user can rewrite her own `profiles.email`
   * (the row is hers to update; only `role` is protected), so anything that
   * picks WHOSE record to read or change by address must use `verifiedEmail`.
   */
  email: string | null;
  /**
   * The address of the auth session itself, trimmed and lowercased, or null
   * when the session carries none. It is what the caller signed in with, and
   * nothing she can edit from the browser.
   */
  verifiedEmail: string | null;
  role: UserRole;
};

/** Roles allowed to reach the staff dashboard at all. */
export const DASHBOARD_ROLES: UserRole[] = ["admin", "staff", "partner"];

/** Roles allowed to administer other users, services and settings. */
export const ADMIN_ROLES: UserRole[] = ["admin"];

/**
 * Short-lived cache so a single user action does not trigger two extra network
 * round-trips per call. Bounded at 30s: a role change takes effect within that
 * window, and revoking a session invalidates the token itself upstream.
 */
const CACHE_TTL_MS = 30_000;
const cache = new Map<string, { expiresAt: number; context: AuthContext }>();

function readCache(token: string): AuthContext | null {
  const hit = cache.get(token);
  if (!hit) return null;
  if (hit.expiresAt < Date.now()) {
    cache.delete(token);
    return null;
  }
  return hit.context;
}

function writeCache(token: string, context: AuthContext): void {
  // Keep the map from growing without bound on a long-lived server instance.
  if (cache.size > 500) cache.clear();
  cache.set(token, { expiresAt: Date.now() + CACHE_TTL_MS, context });
}

/** How long the Auth server may take to say who a token belongs to. */
const VERIFY_DEADLINE_MS = 5000;

type SessionUser = { id: string; email: string | null };

/**
 * Asks Supabase Auth who the token belongs to. Throws `AuthError(401)` for a
 * token it refuses and for a server that could not be asked (a caller we
 * cannot verify is not a caller we serve).
 */
async function verifyToken(token: string): Promise<SessionUser> {
  let answer: Awaited<
    ReturnType<ReturnType<typeof createAuthClient>["getUser"]>
  >;
  try {
    answer = await withTimeout(
      createAuthClient().getUser(token),
      VERIFY_DEADLINE_MS,
      () => {
        throw new AuthError("Could not verify session", 401);
      },
    );
  } catch (err) {
    if (err instanceof AuthError) throw err;
    throw new AuthError("Could not verify session", 401);
  }

  if (answer.error) {
    const kind = classifyAuthError(answer.error);
    throw new AuthError(
      kind === "transient" || kind === "rate_limited"
        ? "Could not verify session"
        : "Invalid or expired session",
      401,
    );
  }

  const user = answer.data?.user;
  if (!user?.id) throw new AuthError("Invalid or expired session", 401);
  return { id: user.id, email: user.email ?? null };
}

/**
 * The access cookie of THIS request, as `proxy.ts` left it (refreshed when it
 * was expiring or gone), or null. Never throws: outside a request there is no
 * cookie store.
 */
export async function requestAccessToken(): Promise<string | null> {
  try {
    const store = await cookies();
    return store.get(ACCESS_TOKEN_COOKIE)?.value || null;
  } catch {
    return null;
  }
}

/**
 * Resolves an access token to a verified user + role.
 * With no token it uses the request's own access cookie (see the top of this
 * file). Throws `AuthError` when there is none, or it is invalid, or the
 * account has no profile.
 */
export async function authenticate(
  tokenArgument: string | null | undefined,
): Promise<AuthContext> {
  // An assistant's call: its OAuth token was verified and the role read from
  // `profiles` for this very request (`verified-caller.ts`).
  const caller: unknown = tokenArgument;
  if (caller instanceof VerifiedCaller) {
    return {
      userId: caller.userId,
      role: caller.role,
      email: null,
      verifiedEmail: null,
    };
  }

  // A token the caller read long before sending it (a dialog left open past
  // its expiry) is judged by its own `exp` first: the proxy has renewed the
  // request's cookie, which serves better than a token that is certainly
  // dead. The argument stays the answer when there is no cookie (and then the
  // Auth server refuses it); the cookie is never trusted unverified.
  const stale = Boolean(tokenArgument) && isTokenExpiring(tokenArgument!, 0);
  const token = !tokenArgument
    ? await requestAccessToken()
    : stale
      ? ((await requestAccessToken()) ?? tokenArgument)
      : tokenArgument;
  if (!token) {
    throw new AuthError("Authentication required", 401);
  }

  const cached = readCache(token);
  if (cached) return cached;

  const sessionUser = await verifyToken(token);
  const userId = sessionUser.id;

  const { data } = await getAdminClient()
    .database.from("profiles")
    .select("role, email")
    .eq("id", userId)
    .single();

  const profile = data as { role: string | null; email: string | null } | null;
  if (!profile?.role) {
    throw new AuthError("No profile associated with this account", 403);
  }

  const context: AuthContext = {
    userId,
    email: profile.email ?? sessionUser.email ?? null,
    verifiedEmail: sessionUser.email?.trim().toLowerCase() || null,
    role: profile.role as UserRole,
  };

  writeCache(token, context);
  return context;
}

/**
 * Authenticates the caller and asserts their role is in `allowed`.
 * Use in Server Actions, which receive the token as an explicit argument.
 */
export async function requireRole(
  token: string | null | undefined,
  allowed: UserRole[] = DASHBOARD_ROLES,
): Promise<AuthContext> {
  const context = await authenticate(token);
  if (!allowed.includes(context.role)) {
    throw new AuthError("Insufficient permissions for this operation", 403);
  }
  return context;
}

/** Extracts the bearer token from an incoming request's Authorization header. */
export function getBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header?.toLowerCase().startsWith("bearer ")) return null;
  return header.slice(7).trim() || null;
}

/**
 * Route Handler variant: reads the token from the request and asserts the role.
 * Throws `AuthError`; pair with `toAuthErrorResponse()` in a try/catch.
 */
export async function requireApiRole(
  request: Request,
  allowed: UserRole[] = DASHBOARD_ROLES,
): Promise<AuthContext> {
  const bearer = getBearerToken(request);
  // No header, no session: the cookie fallback is for Server Actions only.
  if (!bearer) throw new AuthError("Authentication required", 401);
  return requireRole(bearer, allowed);
}

/**
 * Maps a thrown error to an HTTP response, without leaking internals.
 * Returns `null` when the error is not an `AuthError`, so callers can rethrow.
 */
export function toAuthErrorResponse(err: unknown): Response | null {
  if (!(err instanceof AuthError)) return null;
  return Response.json({ error: err.message }, { status: err.status });
}
