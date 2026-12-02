import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_ENDPOINT,
  isTokenExpiring,
  readCookieValue,
} from "@/lib/session-cookies";

/**
 * Where the browser client gets the access token from, kept apart from the
 * client itself so it can be tested without a DOM.
 *
 * It reads the readable access cookie on every request. When the token is
 * about to expire, or is gone after this page HAD one (the cookie vanishes at
 * the token's `exp`), it asks `/api/auth/refresh` (the server holds the
 * httpOnly refresh cookie and answers with a new access token, also written
 * to the cookie) and uses the answer. Concurrent callers share ONE request.
 * It never throws: a failure means "no token", and the query goes out with the
 * public key, as a visitor who is not signed in.
 *
 * A visitor who never had a token on this page makes NO request at all: the
 * refresh cookie is httpOnly, so the page cannot tell "signed out" from "token
 * expired", and asking would cost every anonymous page view a call that
 * always fails. A page that loads signed in has the cookie (`proxy.ts`
 * refreshed it for the navigation), which is how it gets to have seen one.
 */

export type BrowserTokenDeps = {
  /** The `Cookie` string of the page, or null outside a browser. */
  readCookies: () => string | null;
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  now: () => number;
  /** Seconds before `exp` at which a token is already considered stale. */
  leewaySeconds?: number;
  /** How long a refused refresh (401/403) is not asked again. */
  retryAfterRefusalMs?: number;
};

const DEFAULT_LEEWAY_SECONDS = 30;
const DEFAULT_REFUSAL_COOLDOWN_MS = 60_000;
const TRANSIENT_COOLDOWN_MS = 5_000;

function tokenFromBody(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  const token = record.accessToken ?? record.access_token;
  return typeof token === "string" && token ? token : null;
}

export function createBrowserTokenProvider(deps: BrowserTokenDeps) {
  const leeway = deps.leewaySeconds ?? DEFAULT_LEEWAY_SECONDS;
  const refusalCooldown =
    deps.retryAfterRefusalMs ?? DEFAULT_REFUSAL_COOLDOWN_MS;

  let inflight: Promise<string | null> | null = null;
  let blockedUntil = 0;

  const readToken = () =>
    readCookieValue(deps.readCookies(), ACCESS_TOKEN_COOKIE);

  // This page has had an access token (see the top of the file). Set when the
  // provider is made, if the cookie is there, and whenever a call sees one.
  let seenToken = readToken() !== null;

  async function refresh(): Promise<string | null> {
    if (inflight) return inflight;
    if (deps.now() < blockedUntil) return null;

    const request = (async (): Promise<string | null> => {
      try {
        const response = await deps.fetch(REFRESH_ENDPOINT, {
          method: "POST",
          credentials: "include",
          headers: { Accept: "application/json" },
        });
        if (response.status === 401 || response.status === 403) {
          // Nobody is signed in (or the session ended): do not ask again on
          // every query of the page, nor until a token shows up again.
          blockedUntil = deps.now() + refusalCooldown;
          seenToken = false;
          return null;
        }
        if (!response.ok) {
          blockedUntil = deps.now() + TRANSIENT_COOLDOWN_MS;
          return null;
        }
        let fromBody: string | null = null;
        try {
          fromBody = tokenFromBody(await response.json());
        } catch {
          // The route also wrote the cookie: read that instead.
        }
        const token = fromBody ?? readToken();
        if (token) seenToken = true;
        return token;
      } catch {
        blockedUntil = deps.now() + TRANSIENT_COOLDOWN_MS;
        return null;
      }
    })();
    inflight = request;
    // Cleared once settled, whatever happened (and never before it is set).
    void request.then(() => {
      if (inflight === request) inflight = null;
    });
    return request;
  }

  /** The value for supabase-js's `accessToken` option. */
  return async function getAccessToken(): Promise<string | null> {
    if (deps.readCookies() === null) return null; // server render: no browser
    const current = readToken();
    if (current) seenToken = true;
    if (current && !isTokenExpiring(current, leeway, deps.now())) {
      return current;
    }
    // No token now and none ever on this page: a visitor. Nothing to ask.
    if (!current && !seenToken) return null;

    const refreshed = await refresh();
    if (refreshed) return refreshed;

    // The refresh did not give one. A token that is merely close to its end
    // still works for this query; one that is past it only earns a 401.
    return current && !isTokenExpiring(current, 0, deps.now()) ? current : null;
  };
}

let shared: ReturnType<typeof createBrowserTokenProvider> | null = null;

/**
 * The page's ONE provider, for everything in the browser that needs the
 * token: the database client, and the callers of Server Actions and routes
 * (`client-session.ts`). One provider means one refresh in flight whoever
 * asks, and one memory of whether this page ever had a token. Made on first
 * use, which in a browser is also when it first reads the cookie: callers that
 * load with the page ask once at load (see `client-session.ts`).
 */
export function sharedBrowserTokens() {
  if (!shared) {
    shared = createBrowserTokenProvider({
      readCookies: () =>
        typeof document === "undefined" ? null : document.cookie,
      fetch: (input, init) => fetch(input, init),
      now: () => Date.now(),
    });
  }
  return shared;
}
