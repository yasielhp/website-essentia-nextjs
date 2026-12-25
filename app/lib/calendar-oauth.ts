import { randomBytes, timingSafeEqual } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { getGoogleAuthUrl } from "@/lib/google-calendar";
import { signState, verifyState } from "@/lib/oauth-state";

/**
 * SERVER ONLY. Ties a Google Calendar connection to the browser that started
 * it.
 *
 * The signature of the `state` says WE issued it, not to whom: somebody of the
 * team could start a connection to her own account, send the Google address to
 * a colleague, and receive the colleague's calendar. The browser that starts
 * the flow keeps a random value in a cookie, the state carries the same one,
 * and the callback acts only when both arrive together.
 */
const COOKIE = "essentia_calendar_oauth";
const COOKIE_PATH = "/api/google/calendar/callback";
/** The same fifteen minutes the signed state lasts. */
const MAX_AGE_SECONDS = 15 * 60;

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  // `lax`: Google sends the person back with a top-level navigation.
  sameSite: "lax" as const,
  path: COOKIE_PATH,
};

/** The answer that sends this browser, and no other, to Google. */
export function startCalendarOAuth(value: string): NextResponse {
  const nonce = randomBytes(24).toString("base64url");
  const response = NextResponse.json({
    url: getGoogleAuthUrl(signState(`${nonce}.${value}`)),
  });
  response.cookies.set(COOKIE, nonce, {
    ...cookieOptions,
    maxAge: MAX_AGE_SECONDS,
  });
  return response;
}

/** What `startCalendarOAuth` was given, or null when this browser did not start it. */
export function finishCalendarOAuth(
  request: NextRequest,
  signedState: string | null,
): string | null {
  const state = verifyState(signedState);
  const held = request.cookies.get(COOKIE)?.value;
  if (!state || !held) return null;

  const cut = state.indexOf(".");
  if (cut <= 0) return null;
  const a = Buffer.from(state.slice(0, cut));
  const b = Buffer.from(held);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return state.slice(cut + 1);
}
