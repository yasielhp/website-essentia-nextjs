import {
  ADMIN_ROLES,
  AuthError,
  requireRole,
  type AuthContext,
} from "@/lib/auth-guard";
import { getAdminClient } from "@/lib/insforge-admin";
import { readAllPages } from "@/lib/campaigns/paged-read";
import { loggable } from "@/lib/whatsapp/safe-log";

/**
 * The one door every administrator's call about the WhatsApp agent goes
 * through (the editable prompt, the playground, the ratings): who may ask, one
 * clock for the whole call, and the three ways a call can go wrong, said the
 * same way everywhere. It is the agent's own copy of the shape the coupons use
 * (`app/lib/coupons/admin-call.ts`), so the two features share no code.
 *
 * SERVER ONLY (the admin client, the service key).
 *
 *  - WHO: an administrator, asked of the server (`requireRole`, which checks
 *    the token against the auth service and the role against `profiles`),
 *    BEFORE anything else is read or validated. Every way of not being one (no
 *    token, a token that does not check out, a staff member, a partner, a
 *    client) is the same answer, `forbidden`, so the reply says nothing about
 *    which of them it was. The tables hold test conversations that may carry a
 *    real client's bookings, and the team's opinions of the agent.
 *  - WHEN: the call answers within `deadlineMs` whatever the database does. A
 *    step still running at the deadline is left behind, never called back, and
 *    nothing more is begun; the answer is `timeout`, which for a write means
 *    "it may or may not have been saved".
 *  - WHAT FAILED: a database error, a client that throws or anything
 *    unforeseen is `failed`. The database's own text names tables and columns,
 *    so it goes to the log and never into the answer.
 *
 * THE ONLY MODULE OF THE AGENT THAT MAKES THE DATABASE CLIENT
 * (`getAdminClient`): `prompts.ts`, `playground.ts` and `feedback.ts` reach it
 * through `call.db`, so every query of the agent's tables is made after the
 * role check and inside the deadline. `agent-writes.test.ts` fails if any of
 * them imports the client itself. (`tools.ts` reads the booking data the
 * agent's tools are about, behind its own dependencies, and is not one of
 * them.)
 *
 * The model call does NOT run inside this door: a turn can take most of a
 * minute and the door's deadline is a few seconds. The playground uses it in
 * two short calls around the model (see `playground.ts`).
 */

/** The deadline of every ordinary call: the screen waits this long at most. */
export const AGENT_CALL_DEADLINE_MS = 8_000;

export type AdminFailure = "forbidden" | "failed" | "timeout";

/**
 * What a call that READS can fail with: the three above, and `too_large` when
 * a table outgrew what one read holds (`readAllPages` refuses past 10 000 rows
 * or 200 requests rather than return a cut list).
 */
export type AdminReadFailure = AdminFailure | "too_large";

type Db = ReturnType<typeof getAdminClient>["database"];

/** What the database client answers: the rows (or one row) and any error. */
export type DbAnswer = { data: unknown; error: unknown };

/** A step that did not answer in time. */
class Late extends Error {
  constructor(readonly step: string) {
    super(`no answer in time at: ${step}`);
  }
}

/**
 * A step that threw, or was answered with an error. Exported so a core can end
 * its call as `failed` when the database refuses a write for a reason it has
 * no answer for (the text goes to the log, never to the reply).
 */
export class Broke extends Error {
  constructor(
    readonly step: string,
    readonly detail: unknown,
  ) {
    super(`could not ${step}`);
  }
}

/** A paged read that hit the cap of `readAllPages`. */
class TooLarge extends Error {
  constructor(readonly step: string) {
    super(`${step} is longer than a read can hold`);
  }
}

/**
 * `readAllPages` says it hit its cap with an `Error` whose text is fixed
 * ("... read stopped past N rows ...", "... read stopped after N requests
 * ..."). The pattern is anchored so a DATABASE error cannot pass for it.
 */
const isReadCap = (error: unknown): boolean =>
  error instanceof Error &&
  /^[^:]+ read stopped (past|after) \d+ (rows|requests):/.test(error.message);

const TIMEOUT = Symbol("timeout");

/** What `readAllPages` asks of the function that reads one page. */
type PageReader<T> = (
  from: number,
  to: number,
) => PromiseLike<{
  data: T[] | null;
  error: { message: string } | null;
}>;

export type AdminCall = {
  /** The administrator, from the verified session. */
  admin: AuthContext;
  db: Db;
  /**
   * Whether a write was begun and may have landed. Set it to `true` just
   * before a write is sent and back to `false` once the database has answered
   * that it did NOT write.
   */
  wrote: boolean;
  /**
   * Waits for `work` within the deadline. A timeout or a throw ends the whole
   * call (`timeout` / `failed`); the value is returned as it came, so the
   * caller can read an error out of it (a duplicate version is an answer, not
   * a failure).
   */
  run<T>(step: string, work: PromiseLike<T>): Promise<T>;
  /** `run` for a query: the rows, and a database error ends the call as `failed`. */
  rows(step: string, work: PromiseLike<DbAnswer>): Promise<unknown>;
  /**
   * `readAllPages` under the deadline: the whole table, a page at a time. Once
   * the deadline has passed NO further page is requested, and hitting the cap
   * ends the call as `too_large`.
   */
  paged<T>(step: string, what: string, page: PageReader<T>): Promise<T[]>;
};

export type AdminRun<T> =
  | { done: true; value: T; wrote: boolean }
  | { done: false; error: AdminReadFailure; wrote: boolean };

export async function asAdmin<T>(
  accessToken: string | null,
  deadlineMs: number,
  what: string,
  work: (call: AdminCall) => Promise<T>,
): Promise<AdminRun<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expired = false;
  const up = new Promise<typeof TIMEOUT>((resolve) => {
    timer = setTimeout(() => {
      expired = true;
      resolve(TIMEOUT);
    }, deadlineMs);
  });
  // `settled` never rejects, so a step left behind at the deadline cannot
  // become an unhandled rejection later.
  const within = async <V>(
    step: string,
    pending: PromiseLike<V>,
  ): Promise<V> => {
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
  try {
    const admin = await within(
      "the session check",
      requireRole(accessToken, ADMIN_ROLES),
    );
    const call: AdminCall = {
      admin,
      db: getAdminClient().database,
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
          if (error instanceof Late || error instanceof TooLarge) throw error;
          throw new Broke(step, error);
        }
      },
      paged<T>(step: string, what: string, page: PageReader<T>) {
        return call.run(
          step,
          readAllPages<T>(what, (from, to) =>
            expired
              ? Promise.resolve({
                  data: null,
                  error: { message: "no answer in time" },
                })
              : page(from, to),
          ).catch((error: unknown) => {
            throw isReadCap(error) ? new TooLarge(step) : error;
          }),
        );
      },
      async rows(step, pending) {
        const { data, error } = await call.run(step, pending);
        if (error) throw new Broke(step, error);
        return data;
      },
    };
    return { done: true, value: await work(call), wrote };
  } catch (error) {
    if (error instanceof AuthError) {
      return { done: false, error: "forbidden", wrote };
    }
    if (error instanceof Late) {
      console.error(`[whatsapp-agent] ${what}: ${error.message}`);
      return { done: false, error: "timeout", wrote };
    }
    if (error instanceof TooLarge) {
      console.error(`[whatsapp-agent] ${what}: ${error.message}`);
      return { done: false, error: "too_large", wrote };
    }
    // The database's own text stays here: it names columns and constraints.
    // Only its code and message: a refused row's `details` print the row
    // itself ("Failing row contains (...)"), and a row of the agent holds what
    // an administrator typed and a real contact's bookings.
    console.error(
      `[whatsapp-agent] ${what}: could not finish`,
      error instanceof Broke
        ? [error.message, loggable(error.detail)]
        : loggable(error),
    );
    return { done: false, error: "failed", wrote };
  } finally {
    clearTimeout(timer);
  }
}

/** Postgres' code for a unique violation (`whatsapp_agent_prompts_version_key`...). */
const UNIQUE_VIOLATION = "23505";

/** Whether a database error is a unique violation (somebody else got there first). */
export const isUniqueViolation = (error: unknown): boolean =>
  (error as { code?: unknown } | null)?.code === UNIQUE_VIOLATION;

/**
 * Whether the database ITSELF answered with an error: a Postgres error carries
 * its SQLSTATE as a string `code`. An error with none (a gateway's 502 or 504
 * with a text body, a connection that broke) says nothing about whether the
 * row was committed behind it, so the write still counts as possibly landed.
 */
export const databaseAnswered = (error: unknown): boolean =>
  typeof (error as { code?: unknown } | null)?.code === "string";
