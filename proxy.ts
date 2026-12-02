import createMiddleware from "next-intl/middleware";
import { NextResponse, type NextRequest } from "next/server";
import { routing } from "./i18n/routing";
import {
  applySessionChange,
  isSessionChange,
  planSessionUpdate,
} from "./app/lib/auth-session";
import { maintenanceGate } from "./app/lib/maintenance";
import { REFRESH_ENDPOINT } from "./app/lib/session-cookies";

const intlMiddleware = createMiddleware(routing);

/**
 * Paths next-intl must not touch: they live outside the `[locale]` tree, so
 * they have no entry in `routing.pathnames`. The middleware could not resolve
 * them and answered 404 — which is what every "My account" link in the header,
 * and the redirect after signing in, had been getting.
 */
const NON_LOCALE = /^\/(dashboard|account|api|oauth)(\/|$)/;

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  /**
   * Maintenance comes first: nothing below may run during it, least of all the
   * session refresh, which rotates a refresh token the browser could not be
   * handed back.
   */
  const blocked = maintenanceGate(pathname, request.headers);
  if (blocked) return blocked;

  /**
   * The browser's own refresh endpoint makes the exchange itself and writes
   * the cookies of its answer. Refreshing here too would rotate the token
   * twice per call (the route reads the cookies THIS function writes into the
   * request) and send two `Set-Cookie` pairs. Its legacy cookies are cleared
   * by the route.
   */
  if (pathname.replace(/\/+$/, "") === REFRESH_ENDPOINT) {
    const passthrough = NextResponse.next({ request });
    passthrough.headers.set("x-pathname", pathname);
    return passthrough;
  }

  /**
   * Keeps the session cookies fresh before Server Components render.
   *
   * It runs BEFORE the response is built: the new cookies go into the request
   * first (what `NextResponse.next({ request })` forwards, and what next-intl
   * reads) and into the response after, so the page that renders in this very
   * request sees the new access token and the browser stores it.
   *
   * The matcher below is wider than the locale rules need, because the account
   * and the dashboard are exactly where a stale session matters — and they are
   * what the old matcher excluded. The regex above keeps next-intl off them.
   */
  const change = await planSessionUpdate(
    (name) => request.cookies.get(name)?.value,
  );
  const changed = isSessionChange(change);

  if (changed) {
    applySessionChange(
      {
        // The request's cookies take no options, and an empty value is a delete.
        set: (name, value) =>
          value === ""
            ? request.cookies.delete(name)
            : request.cookies.set(name, value),
      },
      change,
    );
  }

  const response = NON_LOCALE.test(pathname)
    ? NextResponse.next({ request })
    : intlMiddleware(request);

  if (changed) applySessionChange(response.cookies, change);

  response.headers.set("x-pathname", pathname);

  return response;
}

export const config = {
  // `monitoring` is the Sentry tunnel (`tunnelRoute` in next.config.ts). It has
  // no entry in `routing.pathnames`, so next-intl would answer 404 and every
  // client-side error report would be lost.
  //
  // `api/promo-modal` is the public, CDN-cacheable answer of the promotional
  // window: the session refresh below would put a `Set-Cookie` on a response
  // the CDN may keep and hand to the next visitor. It reads no session.
  matcher: [
    "/((?!_next|monitoring|opengraph-image|twitter-image|api/promo-modal(?:/|$)|.*\\..*).*)",
  ],
};
