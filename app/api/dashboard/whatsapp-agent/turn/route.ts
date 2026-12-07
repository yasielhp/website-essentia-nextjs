import { NextRequest, NextResponse } from "next/server";
import {
  ADMIN_ROLES,
  AuthError,
  getBearerToken,
  requireApiRole,
} from "@/lib/auth-guard";
import { runTurnCore, type TurnReply } from "@/lib/whatsapp/agent/playground";
import { loggable } from "@/lib/whatsapp/safe-log";

/**
 * POST /api/dashboard/whatsapp-agent/turn  { sessionId, text }
 *
 * One turn of a test conversation with the WhatsApp agent: the pretend
 * client's message in, the agent's reply with what it did and what it cost
 * out. Administrators only. It answers `{ ok: true, message, clientIndex,
 * trace, usage }` or `{ ok: false, error }` (a turn that reached the model and
 * failed also carries `trace`, `partialText` and what it cost), and it never
 * throws.
 *
 * A ROUTE AND NOT A SERVER ACTION, on purpose: a turn is a call to the model
 * and can take most of a minute, and Next runs the Server Actions of a page
 * one at a time, so a turn would hold up every save of the prompt and every
 * rating queued behind it. `maxDuration` is the ceiling of the platform and
 * the turn is fitted inside it (`TURN_TIMING` in the playground).
 *
 * WHO. The bearer token is required: `requireApiRole` has no cookie fallback
 * (that is for Server Actions only), so a request that the browser sends on
 * its own, from another site, is never an authenticated one. The two ways of
 * not being let in are told apart by the status (401 no session, 403 not an
 * administrator) and are the same body, `{ ok: false, error: "forbidden" }`.
 * The role is checked first, BEFORE the body is read or parsed, and the core
 * asks the server again (the token is cached for a moment, so that costs
 * nothing) because it is the one door every call to the agent's tables goes
 * through.
 *
 * Strict body: exactly `{ sessionId, text }`, `text` of at most 4096
 * characters of plain text; anything else is `invalid`. Not cached.
 */

export const maxDuration = 60;

/** More than a message of 4096 characters could ever need, even all escapes. */
const MAX_BODY_CHARS = 64 * 1024;

const NO_STORE = { "Cache-Control": "no-store" };

type Reply =
  TurnReply | { ok: false; error: "forbidden" | "invalid" | "failed" };

/** The HTTP status that goes with a reply; the body is the contract. */
function statusOf(reply: Reply): number {
  if (reply.ok) return 200;
  switch (reply.error) {
    case "invalid":
      return 400;
    case "forbidden":
      return 403;
    case "not_found":
    case "contact_not_found":
      return 404;
    case "busy":
    case "stale":
    case "turn_limit":
    case "prompt_changed":
    case "no_prompt":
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
    case "tool_limit":
    case "empty_reply":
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
      "[whatsapp-agent] the session check of a turn failed:",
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
    return answer(await runTurnCore(getBearerToken(request), body));
  } catch (error) {
    // `runTurnCore` does not throw; this is the net under it.
    console.error("[whatsapp-agent] a turn threw:", loggable(error));
    return answer({ ok: false, error: "failed" });
  }
}
