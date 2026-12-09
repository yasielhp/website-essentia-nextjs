import { NextResponse, type NextRequest } from "next/server";
import { lookupUnsubscribeToken, setNewsletterState } from "@/lib/newsletter";
import {
  isUnsubscribeToken,
  unsubscribePagePath,
} from "@/lib/one-click-unsubscribe";

/**
 * POST /api/newsletter/one-click?token=…  — the one-click unsubscribe of RFC
 * 8058 (see `app/lib/one-click-unsubscribe.ts`).
 *
 * The token is the credential, as on the unsubscribe page: the address is
 * resolved from it and never taken from the caller. Idempotent: unsubscribing
 * twice is unsubscribing once. No cookie, no session, no brake per caller:
 * the POST comes from the mail provider's servers on behalf of many people at
 * once, so a limit per address would refuse real unsubscribes, and the token
 * (a random uuid) cannot be guessed.
 *
 * Answers: 200 when she is off the list, and also for a well-formed token
 * that matches nobody (a contact deleted since: there is nothing to keep
 * sending to, and the answer must not tell a stranger which tokens exist);
 * 400 for something that is not a token; 503 when it could not be written
 * (the provider may try again). Nothing about the address is logged.
 *
 * GET (a person who opens the header's address by hand) only redirects to
 * the unsubscribe page, which asks before doing anything: a link scanner that
 * follows every address of an email must not unsubscribe anybody.
 */

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token");
  if (!isUnsubscribeToken(token)) {
    return NextResponse.json(
      { ok: false, error: "invalid_token" },
      { status: 400, headers: NO_STORE },
    );
  }
  try {
    const found = await lookupUnsubscribeToken(token);
    if ("failed" in found) {
      console.error("[one-click] the token could not be looked up");
      return NextResponse.json(
        { ok: false, error: "try_again" },
        { status: 503, headers: NO_STORE },
      );
    }
    if (found.email) {
      const result = await setNewsletterState(found.email, false);
      if (!result.ok) {
        console.error("[one-click] the unsubscribe could not be written");
        return NextResponse.json(
          { ok: false, error: "try_again" },
          { status: 503, headers: NO_STORE },
        );
      }
    }
    return NextResponse.json({ ok: true }, { status: 200, headers: NO_STORE });
  } catch {
    console.error("[one-click] the unsubscribe failed");
    return NextResponse.json(
      { ok: false, error: "try_again" },
      { status: 503, headers: NO_STORE },
    );
  }
}

export function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token");
  const locale = req.nextUrl.searchParams.get("lang") === "es" ? "es" : "en";
  const target = new URL(
    isUnsubscribeToken(token)
      ? unsubscribePagePath(token, locale)
      : locale === "es"
        ? "/es"
        : "/",
    req.nextUrl.origin,
  );
  return NextResponse.redirect(target, { status: 303, headers: NO_STORE });
}
