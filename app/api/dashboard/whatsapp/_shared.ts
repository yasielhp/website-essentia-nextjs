import {
  ADMIN_ROLES,
  AuthError,
  getBearerToken,
  requireApiRole,
} from "@/lib/auth-guard";
import { loggable } from "@/lib/whatsapp/safe-log";

/**
 * What the four read routes of the WhatsApp inbox have in common
 * (`app/api/dashboard/whatsapp/`): who may ask, how a query is read, and how an
 * answer or a refusal is written.
 *
 * The routes are DOORS. The reads themselves (`app/lib/whatsapp/inbox/read.ts`)
 * ask again who is calling, read within a deadline and answer with a key; this
 * file only turns the bearer token of the request into that call and the key
 * into an HTTP status. They are routes and not Server Actions on purpose: Next
 * runs the actions of a page one at a time, and a poll must not queue behind
 * an administrator's send.
 *
 *  - WHO: administrators only (`ADMIN_ROLES`: `requireApiRole` defaults to
 *    every dashboard role, which would let staff and partners read what clients
 *    wrote to the centre), and only with the `Authorization` header: the
 *    session cookie is for Server Actions, never for a GET another site can
 *    cause. No session is a 401, a session that is not an administrator's a
 *    403, and both say `{ error: "forbidden" }`, so the body tells a stranger
 *    nothing about which it was.
 *  - NOTHING IS CACHED: every answer, refusals included, carries
 *    `Cache-Control: no-store`. A conversation, a file's address and the
 *    unread count are for this request only.
 *  - THE QUERY IS STRICT: only the keys a route lists, each at most once. The
 *    values are not trusted here either: the read validates them (a cursor
 *    comes from the browser and ends up in a filter).
 *  - THE BODY NEVER CARRIES THE DATABASE'S TEXT: a failure is one of a few
 *    keys, and what went wrong stays in the log (`admin-call.ts`).
 */

const NO_STORE = "no-store";

/** One JSON answer, never cached. */
export function reply(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": NO_STORE },
  });
}

/** The status each key a read can answer with stands for. */
const STATUS = {
  forbidden: 403,
  invalid: 400,
  not_found: 404,
  not_stored: 409,
  timeout: 504,
  failed: 500,
} as const;

/** A key a read answered with, as a response. A key nobody knows is a plain failure. */
export function failure(
  error: string,
  extra: Record<string, unknown> = {},
): Response {
  const known = Object.hasOwn(STATUS, error)
    ? (error as keyof typeof STATUS)
    : "failed";
  return reply({ ...extra, error: known }, STATUS[known]);
}

export type Admin = { token: string };

/**
 * Lets an administrator through. The answer is her bearer token (what the
 * reads take) or the response to send back.
 */
export async function guardAdmin(
  request: Request,
): Promise<Admin | { response: Response }> {
  try {
    await requireApiRole(request, ADMIN_ROLES);
  } catch (error) {
    if (error instanceof AuthError) {
      return { response: reply({ error: "forbidden" }, error.status) };
    }
    console.error(
      "[inbox] a route could not check who was asking:",
      loggable(error),
    );
    return { response: failure("failed") };
  }
  const token = getBearerToken(request);
  // `requireApiRole` refuses a request with no header; this is for the types.
  if (!token) return { response: reply({ error: "forbidden" }, 401) };
  return { token };
}

/**
 * The query of a request as a plain object, or null when it holds a key the
 * route does not take or one key more than once.
 */
export function readQuery(
  request: Request,
  allowed: readonly string[],
): Record<string, string> | null {
  let params: URLSearchParams;
  try {
    params = new URL(request.url).searchParams;
  } catch {
    return null;
  }
  const out: Record<string, string> = {};
  for (const key of new Set(params.keys())) {
    if (!allowed.includes(key)) return null;
    const values = params.getAll(key);
    if (values.length !== 1) return null;
    out[key] = values[0]!;
  }
  return out;
}
