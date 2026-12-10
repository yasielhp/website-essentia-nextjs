import { AuthError, requireRole } from "@/lib/auth-guard";
import { getAdminClient } from "@/lib/insforge-admin";
import type { UserRole } from "@/types";
import {
  writeAuditLine,
  type AuditDetail,
  type AuditResult,
  type AuditTargetType,
  type BlogChannel,
} from "./audit";
import type { BlogError, BlogReply } from "./schema";

/**
 * The one door every call of the blog's server module goes through, from the
 * panel's Server Actions and from the assistants' MCP tools alike (and, from
 * phase 2, the publishing cron): who may ask, one clock for the whole call,
 * the ways a call can fail said the same way everywhere, and ONE line in the
 * log (`blog_audit_events`) for every call that passed the role check.
 *
 * SERVER ONLY (the service key), and THE ONLY MODULE THAT MAKES THE DATABASE
 * CLIENT for the blog: `posts.ts`, `categories.ts`, `authors.ts` and
 * `automation.ts` reach it through `call.db`, so every query is made after the
 * role check and inside the deadline (`blog-writes.test.ts` fails if any of
 * them imports the client).
 *
 *  - WHO. From the panel, the session's token is checked against the auth
 *    service and the role against `profiles` (`requireRole`), never what the
 *    browser says about itself. From an assistant, the role is the one the
 *    OAuth token was verified with (`verifyAccessToken`, read again at every
 *    call) and the door checks it again against its own list. Every way of
 *    not being allowed is `forbidden`, and nothing is read, validated, written
 *    or logged before that answer.
 *  - WHEN. The call answers within `deadlineMs` whatever the database does. A
 *    step still running at the deadline is left behind and nothing more is
 *    begun; the answer is `timeout`, which for a write means "it may or may
 *    not have been saved".
 *  - WHAT FAILED. A database error, a client that throws or anything
 *    unforeseen is `failed`. The database's own text names tables and
 *    columns: it goes to the server's log (its message only) and never into
 *    the answer or the audit line.
 *  - WHO DID IT, IN THE HISTORY. Every write is `signed`: it carries the
 *    headers `x-blog-actor` and `x-blog-channel`, which the history trigger of
 *    `blog_posts` (`blog_posts_write_revision`) reads to say who changed the
 *    post and how. It believes them only from the service key.
 */

export type BlogRole = "admin" | "staff";

/** Who may write posts and categories: the team that runs the blog. */
export const BLOG_EDITOR_ROLES: UserRole[] = ["admin", "staff"];
/** Who may change the bylines and the automation: administrators. */
export const BLOG_ADMIN_ROLES: UserRole[] = ["admin"];

/** The deadline of every call: the screen and the assistant wait this long at most. */
export const BLOG_CALL_DEADLINE_MS = 8_000;

/** Who is asking, before the door has checked it. */
export type BlogCaller =
  | { channel: "panel"; accessToken: string | null }
  | {
      channel: "mcp";
      /** The person the OAuth token belongs to. */
      userId: string | null;
      /** Her role as the token was verified with it. */
      role: string;
      /** The OAuth client (the assistant's connection). */
      clientId: string | null;
    };

/** Who is asking, once the door has checked it. */
export type BlogActor = {
  userId: string | null;
  role: BlogRole;
  channel: BlogChannel;
  clientId: string | null;
};

type Db = ReturnType<typeof getAdminClient>["database"];
type DbAnswer = { data: unknown; error: unknown };

/** What a builder that can carry headers looks like (PostgREST's builders can). */
type Signable<B> = { setHeader(name: string, value: string): B };

export type BlogCall = {
  actor: BlogActor;
  db: Db;
  /**
   * Whether a write was begun and may have landed. Set it to `true` just
   * before a write is sent, back to `false` when the database answered that it
   * did NOT write.
   */
  wrote: boolean;
  /** Waits within the deadline; a timeout or a throw ends the call. */
  run<T>(step: string, work: PromiseLike<T>): Promise<T>;
  /** `run` for a query: its rows, and a database error ends the call as `failed`. */
  rows(step: string, work: PromiseLike<DbAnswer>): Promise<unknown>;
  /** Ends the call as `failed` with an error the work read itself. */
  fail(step: string, error: unknown): never;
  /** The write, carrying who asks and how, for the history trigger. */
  signed<B extends Signable<B>>(builder: B): B;
};

/** What the work of a call answers: a value, or a refusal of its own. */
export type BlogOutcome<T> =
  | {
      ok: true;
      value: T;
      targetId?: string | null;
      detail?: AuditDetail;
      requestId?: string | null;
    }
  | {
      ok: false;
      error: Exclude<BlogError, "forbidden" | "failed" | "timeout">;
      field?: string;
      targetId?: string | null;
      detail?: AuditDetail;
      requestId?: string | null;
    };

export type BlogCallSpec = {
  roles: UserRole[];
  /** The action's name in the log (`create_post`, `update_category`...). */
  action: string;
  target: AuditTargetType;
  /** The target, when the call names one before it starts. */
  targetId?: string | null;
  /** False for a read: nothing is logged. */
  audit?: boolean;
  deadlineMs?: number;
};

/** The answer of a call, with whether a write may have landed. */
export type BlogRun<T> = { reply: BlogReply<{ value: T }>; wrote: boolean };

class Late extends Error {
  constructor(readonly step: string) {
    super(`no answer in time at: ${step}`);
  }
}

class Broke extends Error {
  constructor(
    readonly step: string,
    readonly detail: unknown,
  ) {
    super(`could not ${step}`);
  }
}

const TIMEOUT = Symbol("timeout");

/** The database's or the client's words, reduced to a message for the server's log. */
function logged(error: unknown): string {
  if (error instanceof Broke)
    return `${error.message}: ${logged(error.detail)}`;
  if (error instanceof Error) return error.message;
  const message = (error as { message?: unknown } | null)?.message;
  const code = (error as { code?: unknown } | null)?.code;
  return [code, message].filter((v) => typeof v === "string").join(" ");
}

/** The actor from the caller, or null when the caller is not allowed. */
async function actorOf(
  caller: BlogCaller,
  roles: UserRole[],
  within: <V>(step: string, work: PromiseLike<V>) => Promise<V>,
): Promise<BlogActor | null> {
  if (caller.channel === "mcp") {
    if (!(roles as string[]).includes(caller.role)) return null;
    return {
      userId: caller.userId,
      role: caller.role as BlogRole,
      channel: "mcp",
      clientId: caller.clientId,
    };
  }
  try {
    const context = await within(
      "the session check",
      requireRole(caller.accessToken, roles),
    );
    return {
      userId: context.userId,
      role: context.role as BlogRole,
      channel: "panel",
      clientId: null,
    };
  } catch (error) {
    if (error instanceof AuthError) return null;
    throw error;
  }
}

export async function asBlogCall<T>(
  caller: BlogCaller,
  spec: BlogCallSpec,
  work: (call: BlogCall) => Promise<BlogOutcome<T>>,
): Promise<BlogRun<T>> {
  const deadlineMs = spec.deadlineMs ?? BLOG_CALL_DEADLINE_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const up = new Promise<typeof TIMEOUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMEOUT), deadlineMs);
  });
  // `settled` never rejects, so a step left behind at the deadline cannot
  // become an unhandled rejection later.
  const within = async <V>(step: string, pending: PromiseLike<V>) => {
    const settled = Promise.resolve(pending).then(
      (value) => ({ value }),
      (thrown: unknown) => ({ thrown }),
    );
    const outcome = await Promise.race([settled, up]);
    if (outcome === TIMEOUT) throw new Late(step);
    if ("thrown" in outcome) throw outcome.thrown;
    return outcome.value;
  };

  let wrote = false;
  let actor: BlogActor | null = null;
  let db: Db | null = null;
  let outcome: BlogOutcome<T> | null = null;
  let result: AuditResult = "failed";
  let failure: "failed" | "timeout" | null = null;

  try {
    actor = await actorOf(caller, spec.roles, within);
    if (!actor) return { reply: { ok: false, error: "forbidden" }, wrote };
    const who = actor;
    db = getAdminClient().database;
    const call: BlogCall = {
      actor: who,
      db,
      get wrote() {
        return wrote;
      },
      set wrote(next: boolean) {
        wrote = next;
      },
      async run(step, pending) {
        try {
          return await within(step, pending);
        } catch (error) {
          if (error instanceof Late) throw error;
          throw new Broke(step, error);
        }
      },
      async rows(step, pending) {
        const { data, error } = await call.run(step, pending);
        if (error) throw new Broke(step, error);
        return data;
      },
      fail(step, error) {
        throw new Broke(step, error);
      },
      signed(builder) {
        return builder
          .setHeader("x-blog-actor", who.userId ?? "")
          .setHeader("x-blog-channel", who.channel);
      },
    };
    outcome = await work(call);
    result = outcome.ok ? "ok" : "refused";
  } catch (error) {
    if (error instanceof Late) {
      console.error(`[blog] ${spec.action}: ${error.message}`);
      failure = "timeout";
      result = "timeout";
    } else {
      console.error(`[blog] ${spec.action}: ${logged(error)}`);
      failure = "failed";
      result = "failed";
    }
  } finally {
    clearTimeout(timer);
  }

  if (actor && db && spec.audit !== false) {
    await writeAuditLine(db, {
      actorId: actor.userId,
      actorRole: actor.role,
      oauthClientId: actor.clientId,
      channel: actor.channel,
      action: spec.action,
      targetType: spec.target,
      targetId: outcome?.targetId ?? spec.targetId ?? null,
      result,
      reason: outcome && !outcome.ok ? outcome.error : failure,
      detail: {
        ...(outcome?.detail ?? {}),
        ...(outcome && !outcome.ok && outcome.field
          ? { field: outcome.field }
          : {}),
      },
      requestId: outcome?.requestId ?? null,
    });
  }

  if (failure) return { reply: { ok: false, error: failure }, wrote };
  if (!outcome) return { reply: { ok: false, error: "failed" }, wrote };
  if (!outcome.ok) {
    return {
      reply: {
        ok: false,
        error: outcome.error,
        ...(outcome.field ? { field: outcome.field } : {}),
      },
      wrote,
    };
  }
  return { reply: { ok: true, value: outcome.value }, wrote };
}

/** Postgres' code for a unique index refusing a row. */
export const UNIQUE_VIOLATION = "23505";
/** Postgres' code for a foreign key refusing a row or a delete. */
export const FOREIGN_KEY_VIOLATION = "23503";

/** The SQLSTATE of a database error, if it carries one. */
export const codeOf = (error: unknown): string | undefined => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
};
