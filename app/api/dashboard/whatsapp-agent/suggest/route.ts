import { NextRequest, NextResponse } from "next/server";
import {
  ADMIN_ROLES,
  AuthError,
  getBearerToken,
  requireApiRole,
} from "@/lib/auth-guard";
import {
  suggestChangeCore,
  type SuggestReply,
} from "@/lib/whatsapp/agent/suggest";
import { loggable } from "@/lib/whatsapp/safe-log";

/**
 * POST /api/dashboard/whatsapp-agent/suggest  { feedbackIds, expected }
 *
 * «Sugerir un cambio»: the model reads the editable prompt and the corrections
 * chosen, and the proposal is saved as the prompt's DRAFT (never published,
 * never over the fixed limits, which live in code). Administrators only. It
 * answers `{ ok: true, view, summary, previousBody, corrections, usage }` or
 * `{ ok: false, error }` (a call that reached the model and failed also carries
 * `usage`, what it cost), and it never throws.
 *
 * A ROUTE AND NOT A SERVER ACTION, for the reason the turn of the playground
 * is one: a call to the model can take most of a minute and Next runs a page's
 * Server Actions one at a time, so it would hold up every save of the prompt
 * and every rating behind it. `maxDuration` is the ceiling of the platform and
 * the call is fitted inside it (`SUGGEST_TIMING`).
 *
 * WHO. The bearer token is required (`requireApiRole` has no cookie fallback,
 * so a request the browser sends on its own from another site is never an
 * authenticated one). Not being let in is 401 (no session) or 403 (not an
 * administrator), the same body, `{ ok: false, error: "forbidden" }`. The role
 * is checked BEFORE the body is read, and the core asks the server again.
 *
 * Strict body: exactly `{ feedbackIds, expected }`; anything else is `invalid`.
 * Not cached.
 */

export const maxDuration = 60;

/** Ten ids and the prompt's expectation are well under this. */
const MAX_BODY_CHARS = 16 * 1024;

const NO_STORE = { "Cache-Control": "no-store" };

type Reply =
  SuggestReply | { ok: false; error: "forbidden" | "invalid" | "failed" };

/** The HTTP status that goes with a reply; the body is the contract. */
function statusOf(reply: Reply): number {
  if (reply.ok) return 200;
  switch (reply.error) {
    case "invalid":
      return 400;
    case "forbidden":
      return 403;
    case "not_found":
      return 404;
    case "stale":
    case "not_a_correction":
    case "no_change":
      return 409;
    case "rate_limited":
    case "daily_cap":
      return 429;
    case "not_configured":
      return 503;
    case "timeout":
      return 504;
    case "refused":
    case "max_tokens":
    case "empty_reply":
    case "bad_format":
    case "model_error":
      return 502;
    case "failed":
      return 500;
  }
}

const answer = (reply: Reply, status = statusOf(reply)) =>
  NextResponse.json(reply, { status, headers: NO_STORE });

export async function POST(request: NextRequest) {
  try {
    await requireApiRole(request, ADMIN_ROLES);
  } catch (error) {
    if (error instanceof AuthError) {
      return answer({ ok: false, error: "forbidden" }, error.status);
    }
    console.error(
      "[whatsapp-agent] the session check of a suggestion failed:",
      loggable(error),
    );
    return answer({ ok: false, error: "failed" });
  }

  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_CHARS) {
      return answer({ ok: false, error: "invalid" });
    }
    body = JSON.parse(text);
  } catch {
    return answer({ ok: false, error: "invalid" });
  }

  try {
    return answer(await suggestChangeCore(getBearerToken(request), body));
  } catch (error) {
    // `suggestChangeCore` does not throw; this is the net under it.
    console.error("[whatsapp-agent] a suggestion threw:", loggable(error));
    return answer({ ok: false, error: "failed" });
  }
}
