import { NextResponse, type NextRequest } from "next/server";
import {
  clearLegacyCookies,
  clearSessionCookies,
  refreshSessionOnce,
  writeSessionCookies,
} from "@/lib/auth-session";
import { REFRESH_TOKEN_COOKIE } from "@/lib/session-cookies";

/**
 * The browser's refresh endpoint, on this site's own domain.
 *
 * The refresh token lives in an httpOnly cookie of this domain, so only the
 * server can exchange it. The browser client (`app/lib/browser-token.ts`) calls
 * this when its access-token cookie is missing or about to expire:
 *
 * - 200 `{ accessToken }` and both cookies written: the new pair.
 * - 401 `{ error: "no_session" }`: no refresh token, or the Auth server
 *   refused it (the cookies are deleted). The browser stops asking for a while
 *   and queries as a visitor.
 * - 503 `{ error: "unavailable" }`: the Auth server could not be reached. The
 *   cookies are left alone: the session may be perfectly good.
 *
 * `proxy.ts` makes the same exchange on page navigations and for Server
 * Actions. It does NOT run it on this path (it returns early), so the token is
 * rotated once per call and this route is the only one to write the cookies of
 * the answer.
 */
const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(request: NextRequest) {
  const refreshToken = request.cookies.get(REFRESH_TOKEN_COOKIE)?.value;

  if (!refreshToken) {
    const response = NextResponse.json(
      { error: "no_session" },
      { status: 401, headers: NO_STORE },
    );
    // A browser that only has the old backend's cookies loses them here too.
    clearLegacyCookies(response.cookies, (name) => request.cookies.has(name));
    return response;
  }

  const result = await refreshSessionOnce(refreshToken);

  if (result.ok) {
    const response = NextResponse.json(
      { accessToken: result.accessToken },
      { status: 200, headers: NO_STORE },
    );
    writeSessionCookies(
      response.cookies,
      {
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
      },
      (name) => request.cookies.has(name),
    );
    return response;
  }

  if (result.reason === "rejected") {
    const response = NextResponse.json(
      { error: "no_session" },
      { status: 401, headers: NO_STORE },
    );
    clearSessionCookies(response.cookies, (name) => request.cookies.has(name));
    return response;
  }

  return NextResponse.json(
    { error: "unavailable" },
    { status: 503, headers: NO_STORE },
  );
}
