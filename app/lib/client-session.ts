"use client";

import { ACCESS_TOKEN_COOKIE, readCookieValue } from "@/lib/session-cookies";
import { sharedBrowserTokens } from "@/lib/browser-token";

// Note at load whether this page came with a session, while its cookie is
// certainly there: it is what lets `getFreshAccessToken` renew a token that
// expired after an hour of idling. Makes no request.
if (typeof document !== "undefined") sharedBrowserTokens();

/**
 * Browser-side access to the current access token.
 *
 * The token lives in the `essentia_access_token` cookie, set by this app on
 * its own domain and deliberately readable by scripts — the refresh token is
 * the httpOnly one. Reading it here rather than from memory means it survives
 * a full page load, which is what happens whenever the browser moves between
 * the public site, the account and the dashboard: they are separate root
 * layouts. The name lives in `session-cookies.ts`, the one place both sides
 * read it from.
 *
 * The cookie disappears when the token expires. `proxy.ts` renews it on the
 * next navigation and the browser client (`browser-token.ts`) renews it before
 * a query, so a missing cookie here means "no session right now", not
 * "signed out for good". A Server Action that gets `null` from this function
 * is not refused for it: the server falls back to the request's own access
 * cookie, which `proxy.ts` renewed for that very request
 * (`app/lib/auth-guard.ts`). A Route Handler needs the header, so `authFetch`
 * asks for a fresh token (`getFreshAccessToken`).
 *
 * Privileged Server Actions and Route Handlers require this token; see
 * `app/lib/auth-guard.ts` for why it travels explicitly.
 */
export function getAccessToken(): string | null {
  if (typeof document === "undefined") return null;
  return readCookieValue(document.cookie, ACCESS_TOKEN_COOKIE);
}

/**
 * The access token, renewed first when the cookie expired while the page was
 * open (it shares the one refresh in flight with the database client). Null
 * when there is no session. Never throws and, for a visitor who never had a
 * token on this page, never makes a request.
 */
export async function getFreshAccessToken(): Promise<string | null> {
  try {
    return (await sharedBrowserTokens()()) ?? getAccessToken();
  } catch {
    return getAccessToken();
  }
}

/**
 * `fetch` with the caller's access token attached.
 * Use for every request to a route handler guarded by `requireApiRole()`.
 */
export async function authFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> {
  const token = await getFreshAccessToken();
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return fetch(input, { ...init, headers });
}
