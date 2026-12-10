import type { getAdminClient } from "@/lib/insforge-admin";

/**
 * The blog's log (`blog_audit_events`): one row per action that passed the
 * role check, from the panel, an assistant (MCP) or, from phase 2, the
 * publishing cron. SERVER ONLY, and THE ONLY MODULE THAT NAMES THE TABLE
 * (`blog-writes.test.ts` holds it to that). The door (`door.ts`) calls it once
 * per call, after the work, with the result; nothing else writes a line.
 *
 * NO PERSONAL DATA in a line: who did it is an id and a role, and the detail
 * is a closed shape (`AuditDetail`) of field NAMES, post and category slugs, a
 * status and a request id. Never a title, a text, a name, an address or a
 * byline's slug (a person's name). The database's own text never reaches it.
 *
 * Writing the line is best effort: it has its own short limit and never
 * throws, so a log that cannot be written does not undo or hide the action
 * (the failure goes to the server's log, without the row).
 */

type Db = ReturnType<typeof getAdminClient>["database"];

export type BlogChannel = "panel" | "mcp" | "cron";
export type AuditTargetType = "post" | "category" | "author" | "settings";
export type AuditResult = "ok" | "refused" | "failed" | "timeout";

/** What a line may carry beyond its columns. Closed on purpose. */
export type AuditDetail = {
  /** The columns the action changed or wrote (names only). */
  fields?: string[];
  /** The slugs of the post or category concerned (public addresses). */
  slugs?: string[];
  /** The status before and after, when the action moved it. */
  from_status?: string;
  to_status?: string;
  /** A creation answered with the post an earlier call made (same request id). */
  replayed?: boolean;
  /** The field a refusal was about. */
  field?: string;
};

export type AuditLine = {
  actorId: string | null;
  actorRole: "admin" | "staff" | null;
  oauthClientId: string | null;
  channel: BlogChannel;
  action: string;
  targetType: AuditTargetType;
  targetId: string | null;
  result: AuditResult;
  reason: string | null;
  detail: AuditDetail;
  requestId: string | null;
};

/** The longest the log may hold up an answer. */
export const AUDIT_DEADLINE_MS = 3_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTION = /^[a-z][a-z_]{2,59}$/;
const REASON = /^[a-z][a-z_]{1,59}$/;
const REQUEST_ID = /^[A-Za-z0-9._:-]{8,120}$/;
const NAME = /^[a-z][a-z0-9_]{0,59}$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * The detail as it is stored: only the keys of `AuditDetail`, each value
 * checked against its shape (a field name, a slug, a status), so a caller's
 * mistake cannot put free text in the log.
 */
export function cleanDetail(detail: AuditDetail): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const names = (list: string[] | undefined, shape: RegExp) =>
    (list ?? []).filter((v) => typeof v === "string" && shape.test(v));
  if (detail.fields) out.fields = names(detail.fields, NAME).slice(0, 40);
  if (detail.slugs)
    out.slugs = names(detail.slugs, SLUG)
      .filter((v) => v.length <= 120)
      .slice(0, 4);
  for (const key of ["from_status", "to_status", "field"] as const) {
    const value = detail[key];
    if (typeof value === "string" && NAME.test(value)) out[key] = value;
  }
  if (detail.replayed === true) out.replayed = true;
  return out;
}

/** The row, every column checked against what the table's CHECKs accept. */
export function auditRow(line: AuditLine): Record<string, unknown> {
  return {
    actor_id: line.actorId && UUID.test(line.actorId) ? line.actorId : null,
    actor_role: line.actorRole,
    oauth_client_id:
      line.oauthClientId && line.oauthClientId.length <= 200
        ? line.oauthClientId
        : null,
    channel: line.channel,
    action: ACTION.test(line.action) ? line.action : "unknown_action",
    target_type: line.targetType,
    target_id: line.targetId && UUID.test(line.targetId) ? line.targetId : null,
    result: line.result,
    reason: line.reason && REASON.test(line.reason) ? line.reason : null,
    detail: cleanDetail(line.detail),
    request_id:
      line.requestId && REQUEST_ID.test(line.requestId) ? line.requestId : null,
  };
}

/** Writes one line. Never throws; answers whether it was written. */
export async function writeAuditLine(
  db: Db,
  line: AuditLine,
  deadlineMs = AUDIT_DEADLINE_MS,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const insert = Promise.resolve(
      db.from("blog_audit_events").insert(auditRow(line)),
    ).then(
      (answer) => !(answer as { error: unknown }).error,
      () => false,
    );
    const late = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), deadlineMs);
    });
    const written = await Promise.race([insert, late]);
    if (!written) {
      console.error(
        `[blog] the log line of ${line.action} (${line.result}) was not written`,
      );
    }
    return written;
  } catch {
    console.error(
      `[blog] the log line of ${line.action} (${line.result}) was not written`,
    );
    return false;
  } finally {
    clearTimeout(timer);
  }
}
