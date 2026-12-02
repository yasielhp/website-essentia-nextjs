/**
 * The names of the session cookies, and the few pure helpers every side needs
 * to read the access token. Importable from the browser and from the server:
 * it touches no `document`, no `next/headers` and no environment.
 *
 * The model (decided 2026-12-02, same as the one before the move to Supabase):
 *
 * - The ACCESS token lives in a cookie that scripts CAN read, set by this app
 *   on its own domain, so Safari and private windows keep it. The browser
 *   client sends it as the bearer token of its queries.
 * - The REFRESH token lives in an httpOnly cookie on this app's domain. Nothing
 *   in the browser can read it; only the server (the sign-in and sign-out
 *   actions, `/api/auth/refresh` and `proxy.ts`) ever sees it.
 *
 * `@supabase/ssr` is not used on purpose: it leaves the refresh token readable
 * by JavaScript.
 */

/** The access token (a JWT signed by Supabase Auth). Readable by scripts. */
export const ACCESS_TOKEN_COOKIE = "essentia_access_token";

/** The refresh token. httpOnly: only the server reads or writes it. */
export const REFRESH_TOKEN_COOKIE = "essentia_refresh_token";

/** The access cookie of the Insforge era. Its tokens are worthless now. */
export const LEGACY_ACCESS_TOKEN_COOKIE = "insforge_access_token";

/** The refresh cookie of the Insforge era. Its tokens are worthless now. */
export const LEGACY_REFRESH_TOKEN_COOKIE = "insforge_refresh_token";

/**
 * Cookies of the old backend that must be deleted whenever they are seen
 * (`proxy.ts`, sign-in, sign-out): a browser that had a session at the cutover
 * would otherwise carry two dead tokens for as long as their max-age lasts.
 */
export const LEGACY_SESSION_COOKIES = [
  LEGACY_ACCESS_TOKEN_COOKIE,
  LEGACY_REFRESH_TOKEN_COOKIE,
] as const;

/** Where the browser asks for a new access token. See `app/lib/insforge.ts`. */
export const REFRESH_ENDPOINT = "/api/auth/refresh";

/**
 * Reads one cookie out of a `Cookie` header or of `document.cookie`. Returns
 * null when it is absent or empty. The value is URL-decoded (a malformed
 * escape yields the raw value rather than throwing).
 */
export function readCookieValue(
  cookieHeader: string | null | undefined,
  name: string,
): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    const raw = part.slice(eq + 1).trim();
    if (!raw) return null;
    try {
      return decodeURIComponent(raw) || null;
    } catch {
      return raw;
    }
  }
  return null;
}

/**
 * The `exp` claim of a JWT, in seconds since the epoch, or null when the token
 * is not a JWT, has no `exp`, or cannot be read. It does NOT verify anything:
 * it only decides whether to ask for a fresh token before using this one.
 */
export function jwtExpiresAt(token: string): number | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const claims = JSON.parse(atob(padded)) as { exp?: unknown };
    return typeof claims.exp === "number" && Number.isFinite(claims.exp)
      ? claims.exp
      : null;
  } catch {
    return null;
  }
}

/**
 * True when the token is already past its `exp`, or will be within
 * `leewaySeconds`. A token whose expiry cannot be read is NOT expiring: the
 * server is the one that decides it is bad.
 */
export function isTokenExpiring(
  token: string,
  leewaySeconds = 30,
  nowMs: number = Date.now(),
): boolean {
  const exp = jwtExpiresAt(token);
  if (exp === null) return false;
  return exp * 1000 - nowMs <= leewaySeconds * 1000;
}
