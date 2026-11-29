import {
  ADMIN_ROLES,
  AuthError,
  requireRole,
  type AuthContext,
} from "@/lib/auth-guard";
import { getAdminClient } from "@/lib/insforge-admin";
import { readAllPages } from "@/lib/campaigns/paged-read";

/**
 * The one door every administrator's coupon call goes through, reads and
 * writes alike (`save.ts`, `read.ts`): who may ask, one clock for the whole
 * call, and the three ways a call can go wrong, said the same way everywhere.
 *
 * SERVER ONLY (the admin client, the service key).
 *
 * It is the door of the DASHBOARD's calls. The MCP tools for coupons and the
 * welcome window (`app/api/[transport]/tools/coupons.ts`, read only) reach the
 * same reads through a handle of their own (`app/lib/mcp/read-handle.ts`) after
 * the role check of `defineTool` (administrators only, from the OAuth token).
 *
 *  - WHO: an administrator, asked of the server (`requireRole`, which checks
 *    the token against the auth service and the role against `profiles`),
 *    BEFORE anything else is read or validated: even the list is behind it,
 *    because a coupon's uses carry customers' addresses. Every way of not
 *    being one (no token, a token that does not check out, a staff member, a
 *    partner, a client) is the same answer, `forbidden`, so the reply says
 *    nothing about which of them it was.
 *  - WHEN: the call answers within `deadlineMs` whatever the database does. A
 *    step still running at the deadline is left behind, never called back, and
 *    nothing more is begun; the answer is `timeout`, which for a write means
 *    "it may or may not have been saved" (as `saveSessionType` says).
 *  - WHAT FAILED: a database error, a client that throws or anything
 *    unforeseen is `failed`. The database's own text names tables and columns,
 *    so it goes to the log and never into the answer.
 *
 * The keys it can add on its own are `AdminFailure`, and `too_large` for a
 * read that stopped at the cap of `readAllPages` (see `paged`); a refusal that
 * belongs to a call (`code_taken`, `not_found`...) is that call's own value.
 *
 * THE ONLY MODULE THAT MAKES THE DATABASE CLIENT (`getAdminClient`): `save.ts`
 * and `read.ts` reach it through `call.db`, so every query of a coupon call is
 * made after the role check and inside the deadline. A test
 * (`coupons-writes.test.ts`) fails if either of them imports the client itself.
 */

/** The deadline of every call: the screen waits this long at most. */
export const COUPON_CALL_DEADLINE_MS = 8_000;

export type AdminFailure = "forbidden" | "failed" | "timeout";

/**
 * What a call that READS can fail with: the three above, and `too_large` when
 * a table outgrew what one read holds (`readAllPages` refuses past 10 000
 * rows or 200 requests rather than return a cut list). That is not a transient
 * failure: retrying will not help, so it has a key of its own.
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

/** A step that threw, or was answered with an error. */
class Broke extends Error {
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
 * ..."); there is no class to test. The pattern is anchored so a DATABASE
 * error cannot pass for it: `readAllPages` words those "<what> read failed:
 * <the database's text>", and a colon before "read stopped" is not the cap.
 * `read.test.ts` runs the real function past the cap, so a change of those
 * words fails there.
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
   * that it did NOT write; the caller reads it to know whether anything the
   * site shows may have changed.
   */
  wrote: boolean;
  /**
   * Waits for `work` within the deadline. A timeout or a throw ends the whole
   * call (`timeout` / `failed`); the value is returned as it came, so the
   * caller can read an error out of it (a duplicate code is an answer, not a
   * failure).
   */
  run<T>(step: string, work: PromiseLike<T>): Promise<T>;
  /** `run` for a query: the rows, and a database error ends the call as `failed`. */
  rows(step: string, work: PromiseLike<DbAnswer>): Promise<unknown>;
  /**
   * `readAllPages` under the deadline: the whole table, a page at a time, the
   * way every list of rows is read here. Two things `run` alone does not give:
   *  - once the deadline has passed, NO further page is requested (the loop
   *    inside `readAllPages` cannot be cancelled, so each request first asks
   *    whether the clock has run out, and ends the read if it has, instead of
   *    going on in the background through every page of a big table);
   *  - hitting the cap of `readAllPages` ends the call as `too_large`.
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
      console.error(`[coupons] ${what}: ${error.message}`);
      return { done: false, error: "timeout", wrote };
    }
    if (error instanceof TooLarge) {
      console.error(`[coupons] ${what}: ${error.message}`);
      return { done: false, error: "too_large", wrote };
    }
    // The database's own text stays here: it names columns and constraints.
    console.error(
      `[coupons] ${what}: could not finish`,
      error instanceof Broke ? [error.message, error.detail] : error,
    );
    return { done: false, error: "failed", wrote };
  } finally {
    clearTimeout(timer);
  }
}
