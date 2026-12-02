import {
  ACCESS_TOKEN_COOKIE,
  LEGACY_SESSION_COOKIES,
  REFRESH_TOKEN_COOKIE,
  isTokenExpiring,
  jwtExpiresAt,
} from "@/lib/session-cookies";
import { createAuthClient } from "@/lib/auth-client";

/**
 * The server's half of the session: which cookies are written, with which
 * flags, how a refresh token is exchanged, and how a failure of Supabase Auth
 * (GoTrue) is told apart.
 *
 * SERVER ONLY (it reaches the Auth server), and not a `"use server"` module:
 * every export of one is a public endpoint. Used by the sign-in and sign-out
 * actions, `/api/auth/refresh` and `proxy.ts`.
 *
 * The model is the one this site has always had (see `session-cookies.ts`):
 * the access token in a cookie scripts can read, the refresh token in an
 * httpOnly one, both on this app's own domain. `@supabase/ssr` is not used
 * because it leaves the refresh token readable by JavaScript.
 */

export type CookieOptions = {
  path?: string;
  sameSite?: "lax" | "strict" | "none";
  secure?: boolean;
  httpOnly?: boolean;
  expires?: Date;
  maxAge?: number;
};

/**
 * Anything cookies can be written to: the store of `next/headers`, a
 * `NextResponse.cookies`, or the small adapter `proxy.ts` puts over the
 * request's cookies (which takes no options).
 */
export type CookieJar = {
  set(name: string, value: string, options?: CookieOptions): unknown;
};

/**
 * How long the refresh cookie lives. GoTrue's refresh tokens are opaque (no
 * `exp` to copy, which is what the old backend's cookie did), and they do not
 * expire by themselves, so the browser is what bounds them. Seven days is an
 * ASSUMPTION about the lifetime of the old session: the old cookie policy says
 * only "Session / until you sign out" and the old refresh cookie could not be
 * read. Each refresh writes it again, so it is
 * seven days of INACTIVITY.
 */
export const REFRESH_COOKIE_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

function baseOptions(): Required<Pick<CookieOptions, "path" | "sameSite">> & {
  secure: boolean;
} {
  return {
    path: "/",
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  };
}

/** Readable by scripts; it lives as long as the token does. */
export function accessCookieOptions(accessToken: string): CookieOptions {
  const exp = jwtExpiresAt(accessToken);
  return {
    ...baseOptions(),
    httpOnly: false,
    ...(exp !== null ? { expires: new Date(exp * 1000) } : {}),
  };
}

/** The refresh token: httpOnly, so nothing in the browser can read it. */
export function refreshCookieOptions(): CookieOptions {
  return {
    ...baseOptions(),
    httpOnly: true,
    maxAge: REFRESH_COOKIE_MAX_AGE_SECONDS,
  };
}

function expiredOptions(): CookieOptions {
  return { ...baseOptions(), expires: new Date(0), maxAge: 0 };
}

export type SessionTokens = { accessToken: string; refreshToken: string };

/** Writes the two session cookies, and removes the old backend's. */
export function writeSessionCookies(
  jar: CookieJar,
  tokens: SessionTokens,
  present?: (name: string) => boolean,
): void {
  jar.set(
    ACCESS_TOKEN_COOKIE,
    tokens.accessToken,
    accessCookieOptions(tokens.accessToken),
  );
  jar.set(REFRESH_TOKEN_COOKIE, tokens.refreshToken, refreshCookieOptions());
  clearLegacyCookies(jar, present);
}

/** Deletes both session cookies (and the old backend's). */
export function clearSessionCookies(
  jar: CookieJar,
  present?: (name: string) => boolean,
): void {
  jar.set(ACCESS_TOKEN_COOKIE, "", expiredOptions());
  jar.set(REFRESH_TOKEN_COOKIE, "", expiredOptions());
  clearLegacyCookies(jar, present);
}

/**
 * Deletes the cookies of the old backend. With `present` only the ones the
 * request carried are touched, so a browser that never had them gets no
 * `Set-Cookie` for nothing.
 */
export function clearLegacyCookies(
  jar: CookieJar,
  present?: (name: string) => boolean,
): void {
  for (const name of LEGACY_SESSION_COOKIES) {
    if (present && !present(name)) continue;
    jar.set(name, "", expiredOptions());
  }
}

/** What a request that carried these cookies should change, if anything. */
export type SessionChange = {
  /** New tokens to write (a refresh succeeded). */
  tokens: SessionTokens | null;
  /** The session is dead: delete both cookies. */
  clearSession: boolean;
  /** The old backend's cookies the request carried. */
  legacy: string[];
};

export const NO_CHANGE: SessionChange = {
  tokens: null,
  clearSession: false,
  legacy: [],
};

export function isSessionChange(change: SessionChange): boolean {
  return Boolean(
    change.tokens || change.clearSession || change.legacy.length > 0,
  );
}

/** Applies a `SessionChange` to a jar (the request's, then the response's). */
export function applySessionChange(
  jar: CookieJar,
  change: SessionChange,
): void {
  if (change.tokens) {
    jar.set(
      ACCESS_TOKEN_COOKIE,
      change.tokens.accessToken,
      accessCookieOptions(change.tokens.accessToken),
    );
    jar.set(
      REFRESH_TOKEN_COOKIE,
      change.tokens.refreshToken,
      refreshCookieOptions(),
    );
  } else if (change.clearSession) {
    jar.set(ACCESS_TOKEN_COOKIE, "", expiredOptions());
    jar.set(REFRESH_TOKEN_COOKIE, "", expiredOptions());
  }
  clearLegacyCookies(jar, (name) => change.legacy.includes(name));
}

// ---------------------------------------------------------------------------
// Failures of Supabase Auth
// ---------------------------------------------------------------------------

export type AuthFailure =
  /** A wrong email or password (GoTrue answers the same for an unknown email). */
  | "invalid_credentials"
  /** The account exists but its address was never confirmed. */
  | "unconfirmed"
  /** The address already has an account. */
  | "exists"
  /** Too many requests (GoTrue's own limits). Says nothing about the caller. */
  | "rate_limited"
  /** The server could not be reached or answered 5xx. Says nothing either. */
  | "transient"
  /** The token or code was refused: expired, used, unknown, wrong. */
  | "rejected"
  | "other";

type ErrorLike = {
  name?: unknown;
  status?: unknown;
  code?: unknown;
  message?: unknown;
};

/**
 * Tells GoTrue's failures apart by `code` and status, never by "any error":
 * a wrong password counts against the account, an outage or a rate limit of
 * the Auth server must not (it would lock real accounts, against the
 * fail-open rule of `auth-security.ts`).
 */
export function classifyAuthError(error: unknown): AuthFailure {
  if (!error || typeof error !== "object") return "other";
  const e = error as ErrorLike;
  const code = typeof e.code === "string" ? e.code : "";
  const status = typeof e.status === "number" ? e.status : null;
  const message = typeof e.message === "string" ? e.message : "";

  if (code === "invalid_credentials") return "invalid_credentials";
  // Servers older than the error codes answer 400 with this sentence only.
  if (!code && status === 400 && /invalid login credentials/i.test(message)) {
    return "invalid_credentials";
  }
  if (code === "email_not_confirmed") return "unconfirmed";
  if (!code && status === 400 && /email not confirmed/i.test(message)) {
    return "unconfirmed";
  }
  if (code === "email_exists" || code === "user_already_exists")
    return "exists";
  if (
    code === "over_request_rate_limit" ||
    code === "over_email_send_rate_limit" ||
    status === 429
  ) {
    return "rate_limited";
  }
  if (
    e.name === "AuthRetryableFetchError" ||
    status === 0 ||
    (status !== null && status >= 500)
  ) {
    return "transient";
  }
  // A 401, 403 or 404 with NO code is what a gateway says, never GoTrue (it
  // always sends a code): Kong's `You cannot consume this service` when the
  // service key the server holds is not the one the gateway knows (rotated in
  // one place and not in the other), or a route that is not there during a
  // redeploy. Nothing about the person was judged, so it is not a wrong
  // password and not a wrong code: it must spend none of her attempts, as
  // `classifyRefreshError` already reads the same answer.
  if (!code && (status === 401 || status === 403 || status === 404)) {
    return "transient";
  }
  if (
    code === "refresh_token_not_found" ||
    code === "refresh_token_already_used" ||
    code === "session_expired" ||
    code === "session_not_found" ||
    code === "bad_jwt" ||
    code === "otp_expired" ||
    code === "user_not_found" ||
    status === 400 ||
    status === 401 ||
    status === 403 ||
    status === 404 ||
    status === 422
  ) {
    return "rejected";
  }
  return "other";
}

/**
 * Whether a failure says only that the session a token belongs to is already
 * gone: supabase-js turns the server's `session_not_found` into
 * `AuthSessionMissingError` ("Auth session missing!", status 400, no code).
 * Ending a session that no longer exists is not a failure to report: GoTrue
 * deletes every session of an account whose password the admin API changes,
 * so the reset flow's own `signOut("global")` after the change always finds
 * it so.
 */
export function isSessionGone(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as ErrorLike;
  return e.name === "AuthSessionMissingError" || e.code === "session_not_found";
}

/** Resolves with `fallback()` if `work` has not settled after `ms`: a limit for a call that has none. */
export function withTimeout<T>(
  work: Promise<T>,
  ms: number,
  fallback: () => T,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      // A `fallback` that throws rejects the race, as an error of `work` would.
      try {
        resolve(fallback());
      } catch (error) {
        reject(error);
      }
    }, ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

// ---------------------------------------------------------------------------
// Refreshing a session
// ---------------------------------------------------------------------------

export type RefreshResult =
  | {
      ok: true;
      accessToken: string;
      refreshToken: string;
      user: { id: string; email: string | null };
    }
  /**
   * `rejected`: the refresh token is dead (revoked, used, expired): the
   * session is over. `transient`: nobody knows (the server is down or slow, a
   * gateway answered for it): the cookies must stay as they are.
   */
  | { ok: false; reason: "rejected" | "transient" };

/**
 * GoTrue's own error codes for a refresh token that will never work again.
 * `session_not_found` and `session_expired` are the session behind it gone
 * (signed out elsewhere, timebox or inactivity limit); `user_not_found` and
 * `user_banned` the account.
 */
const DEAD_REFRESH_CODES = new Set([
  "refresh_token_not_found",
  "refresh_token_already_used",
  "session_not_found",
  "session_expired",
  "user_not_found",
  "user_banned",
]);

/**
 * Whether a failed refresh means the session is over (`rejected`) or tells us
 * nothing (`transient`).
 *
 * A session is cleared ONLY on GoTrue's own word: one of the codes above (or
 * its 400 `validation_failed` "Refresh token is not valid", below). A
 * 401, 403 or 404 with no code is what a gateway says (Kong with a rotated
 * key, a route that is not there during a redeploy, an HTML error page): it
 * must not sign everybody out at once. A server that predates error codes
 * answers 400 with the sentence "Invalid Refresh Token: ..." and is read the
 * same way (the sentence is GoTrue's, no proxy writes it). A network error, a
 * timeout, a 5xx, a rate limit, a body that is not GoTrue's JSON and anything
 * unrecognised are all `transient`.
 */
export function classifyRefreshError(error: unknown): "rejected" | "transient" {
  if (!error || typeof error !== "object") return "transient";
  const e = error as ErrorLike;
  const code = typeof e.code === "string" ? e.code : "";
  // A refresh token that is not even shaped like one (a truncated or damaged
  // cookie) is answered 400 `validation_failed` with this sentence (GoTrue
  // 2.186, seen against a real server: only a token of the exact length it
  // issues gets as far as `refresh_token_not_found`). It can never work, so it
  // ends the session like any other dead token; the same code with another
  // sentence stays `transient`, since it may be about the request and not the
  // token.
  if (
    code === "validation_failed" &&
    e.status === 400 &&
    typeof e.message === "string" &&
    /^refresh token is not valid\b/i.test(e.message.trim())
  ) {
    return "rejected";
  }
  if (code) return DEAD_REFRESH_CODES.has(code) ? "rejected" : "transient";
  if (
    e.status === 400 &&
    typeof e.message === "string" &&
    /^invalid refresh token\b/i.test(e.message.trim())
  ) {
    return "rejected";
  }
  return "transient";
}

/**
 * How long a REQUEST waits for an exchange. It does not bound the exchange:
 * see `refreshSessionOnce`.
 */
export const REFRESH_DEADLINE_MS = 3000;

/**
 * The longest an exchange itself may run before it is given up on. The Auth
 * client retries a network failure for about 30 s, always with the same
 * token, so this is just above that: nothing in this file can hang for ever.
 */
export const REFRESH_HARD_LIMIT_MS = 35_000;

/**
 * How long the answer for one refresh token is kept to be handed to a
 * concurrent request with the same token. GoTrue rotates the refresh token on
 * every use. A second use of the old one is tolerated when it is the very
 * previous token (the caller "failed to save" the answer) or lands within the
 * server's reuse interval (10 s by default); any other reuse is refused as
 * `refresh_token_already_used` (older GoTrue versions also revoked the whole
 * session; 2.186.0, seen against a real server, leaves the session alive and
 * the current token working). The page, its prefetches and the browser's own
 * `POST /api/auth/refresh` all fire at once when the access token expires, so
 * the ones that land in the same instance get the SAME new pair instead of
 * each spending the old token. Requests on other instances cannot be helped
 * here: they rely on the server's tolerance of the previous token.
 */
export const REFRESH_SHARE_MS = 15_000;

/**
 * How long a SUCCESSFUL exchange nobody was given the answer of is kept: the
 * request that started it stopped waiting (`REFRESH_DEADLINE_MS`) and the
 * exchange finished later. The browser still holds the old token, so the next
 * request with it must get THAT pair, not spend the old token again. Handing
 * the new pair to whoever presents its parent is what the Auth server itself
 * does inside its reuse window.
 */
export const REFRESH_UNDELIVERED_KEEP_MS = 5 * 60_000;

/**
 * After a request gave up waiting for an exchange still in flight, later
 * requests do not wait for it either for this long (they get `transient` at
 * once): during an outage only the first request pays the deadline.
 */
export const REFRESH_SLOW_SKIP_MS = 10_000;

type Shared = {
  /** When the exchange started. */
  at: number;
  promise: Promise<RefreshResult>;
  settled: boolean;
  /** Some request was handed this exchange's answer (a refusal too). */
  delivered: boolean;
  /** When a request last stopped waiting for it, if one did. */
  slowAt: number | null;
};
const shared = new Map<string, Shared>();

const TRANSIENT: RefreshResult = { ok: false, reason: "transient" };

async function exchange(refreshToken: string): Promise<RefreshResult> {
  try {
    const work = createAuthClient()
      .refreshSession({ refresh_token: refreshToken })
      .then((answer): RefreshResult => {
        const session = answer.data?.session;
        if (answer.error) {
          return { ok: false, reason: classifyRefreshError(answer.error) };
        }
        // An answer with neither a session nor an error says nothing about
        // the token: never a reason to end a session.
        if (!session?.access_token || !session.refresh_token) return TRANSIENT;
        return {
          ok: true,
          accessToken: session.access_token,
          refreshToken: session.refresh_token,
          user: {
            id: session.user.id,
            email: session.user.email ?? null,
          },
        };
      });
    return await withTimeout(work, REFRESH_HARD_LIMIT_MS, () => TRANSIENT);
  } catch (error) {
    console.error(
      "[auth-session] refresh failed:",
      error instanceof Error ? error.message : "unknown",
    );
    return TRANSIENT;
  }
}

/**
 * Exchanges a refresh token for a new pair. Never throws.
 *
 * ONE exchange runs per refresh token and EVERY request that carries that
 * token waits on the same promise, each for at most `REFRESH_DEADLINE_MS`. The
 * deadline bounds the wait, never the exchange: a request that stops waiting
 * leaves the exchange running, and when it lands (the Auth server was merely
 * slow) its pair is kept (`REFRESH_UNDELIVERED_KEEP_MS`) and given to the next
 * request that arrives with the old token. Abandoning the exchange instead
 * would throw away a pair the server already issued, and the next attempt
 * with the old token would then be a reuse.
 *
 * Kept for `REFRESH_SHARE_MS` after a success that was delivered and after a
 * refusal; a transient failure is not kept, so the next call tries again.
 */
export function refreshSessionOnce(
  refreshToken: string,
  now: number = Date.now(),
  deadlineMs: number = REFRESH_DEADLINE_MS,
): Promise<RefreshResult> {
  const hit = shared.get(refreshToken);
  if (hit) {
    if (!hit.settled) {
      if (hit.slowAt !== null && now - hit.slowAt < REFRESH_SLOW_SKIP_MS) {
        return Promise.resolve(TRANSIENT);
      }
      return wait(hit, now, deadlineMs);
    }
    const keep = hit.delivered ? REFRESH_SHARE_MS : REFRESH_UNDELIVERED_KEEP_MS;
    if (now - hit.at < keep) return wait(hit, now, deadlineMs);
    shared.delete(refreshToken);
  }

  if (shared.size > 200) {
    for (const [key, entry] of shared) {
      if (
        entry.settled &&
        now - entry.at >=
          (entry.delivered ? REFRESH_SHARE_MS : REFRESH_UNDELIVERED_KEEP_MS)
      ) {
        shared.delete(key);
      }
    }
  }

  const entry: Shared = {
    at: now,
    promise: exchange(refreshToken),
    settled: false,
    delivered: false,
    slowAt: null,
  };
  shared.set(refreshToken, entry);
  void entry.promise.then((result) => {
    entry.settled = true;
    if (!result.ok && result.reason === "transient") {
      if (shared.get(refreshToken) === entry) shared.delete(refreshToken);
    }
  });
  return wait(entry, now, deadlineMs);
}

/** One request's wait for an exchange: the answer, or `transient` at the deadline. */
async function wait(
  entry: Shared,
  now: number,
  deadlineMs: number,
): Promise<RefreshResult> {
  const slow = Symbol("slow");
  const outcome = await withTimeout<RefreshResult | typeof slow>(
    entry.promise,
    deadlineMs,
    () => slow,
  );
  if (outcome === slow) {
    entry.slowAt = now;
    return TRANSIENT;
  }
  if (!entry.delivered) {
    // The share window counts from the first time the answer was handed over.
    entry.delivered = true;
    entry.at = now;
  }
  return outcome;
}

/** Forgets what `refreshSessionOnce` kept. For tests. */
export function resetRefreshShare(): void {
  shared.clear();
}

/** How close to expiry an access token is refreshed (as the old SDK did). */
export const REFRESH_LEEWAY_SECONDS = 60;

/**
 * What a request carrying these cookies should change.
 *
 * - The access token is fine: nothing (the common case; no request is made).
 * - The access token is expiring or already gone (the cookie vanishes at the
 *   token's `exp`) and a refresh token is present: exchange it. A new pair is
 *   written; a refused refresh token deletes both cookies; a server that could
 *   not answer changes NOTHING, so a blip of the VPS does not sign everybody
 *   out.
 * - An access token with no refresh token: it cannot be renewed, so it goes.
 * - The old backend's cookies are deleted whenever they are seen.
 */
export async function planSessionUpdate(
  read: (name: string) => string | null | undefined,
  leewaySeconds: number = REFRESH_LEEWAY_SECONDS,
): Promise<SessionChange> {
  const legacy = LEGACY_SESSION_COOKIES.filter((name) => Boolean(read(name)));
  const base: SessionChange = { ...NO_CHANGE, legacy: [...legacy] };

  const access = read(ACCESS_TOKEN_COOKIE) || null;
  const refresh = read(REFRESH_TOKEN_COOKIE) || null;

  // A token whose expiry cannot be read is refreshed too (as the old SDK
  // did): the Auth server is the one that decides it is bad.
  if (
    access &&
    jwtExpiresAt(access) !== null &&
    !isTokenExpiring(access, leewaySeconds)
  ) {
    return base;
  }

  if (!refresh) {
    return access ? { ...base, clearSession: true } : base;
  }

  const result = await refreshSessionOnce(refresh);
  if (result.ok) {
    return {
      ...base,
      tokens: {
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
      },
    };
  }
  return result.reason === "rejected" ? { ...base, clearSession: true } : base;
}
