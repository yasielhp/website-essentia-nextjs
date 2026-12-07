import {
  ADMIN_ROLES,
  AuthError,
  requireRole,
  type AuthContext,
} from "@/lib/auth-guard";
import { getAdminClient } from "@/lib/insforge-admin";

/**
 * The one door every administrator's call to the WhatsApp inbox goes through,
 * reads and writes alike (`read.ts`, `send.ts`, `state.ts`): who may ask, one
 * clock for the whole call, and the three ways a call can go wrong, said the
 * same way everywhere. The same shape as the coupons' door
 * (`app/lib/coupons/admin-call.ts`), and its own: the inbox holds what
 * clients wrote to the centre, health matters included, so nothing of it is
 * ever behind another feature's lock.
 *
 * SERVER ONLY (the admin client, the service key).
 *
 *  - WHO: an administrator, asked of the server (`requireRole`, which checks
 *    the token against the auth service and the role against `profiles`),
 *    BEFORE anything else is read, validated or built: even the list is behind
 *    it. Every way of not being one (no token, a token that does not check
 *    out, a staff member, a partner, a client) is the same answer,
 *    `forbidden`, so the reply says nothing about which of them it was.
 *  - WHEN: the call answers within `deadlineMs` whatever the database does. A
 *    step still running at the deadline is left behind, never called back, and
 *    nothing more is begun; the answer is `timeout`, which for a write means
 *    "it may or may not have been saved": `wrote` says whether one was begun.
 *  - ONE CLOCK: `call.now` is read once, right after the session check, and is
 *    what the 24-hour window, the stuck-send rule and every stamp of the call
 *    use, so one call never judges the window by one instant and stamps the
 *    answer with another.
 *  - WHAT FAILED: a database error, a client that throws or anything
 *    unforeseen is `failed`. The database's own text names tables and columns,
 *    so it goes to the log and never into the answer.
 *
 * THE ONLY MODULE THAT MAKES THE DATABASE CLIENT FOR THE INBOX'S DASHBOARD
 * CALLS (`getAdminClient`): `read.ts`, `send.ts` and `state.ts` reach it
 * through `call.db` and the storage through `call.storage`, so every query of
 * an inbox call is made after the role check and inside the deadline.
 * `inbox-writes.test.ts` fails if any of them imports the client itself. (The
 * webhook is handed its own client by its route and stores what Meta sends; it
 * does not come through here: nobody is signed in.)
 */

/** The deadline of an ordinary call: the screen waits this long at most. */
export const INBOX_CALL_DEADLINE_MS = 8_000;

/**
 * The deadline of a reply. Meta's own request gives up at 10 seconds, so the
 * coupons' 8 would cut a normal send in the middle and leave the row at
 * `sending`; 15 lets a send that takes its full time still close its row.
 */
export const INBOX_SEND_DEADLINE_MS = 15_000;

/**
 * The deadline of copying a file by hand: an address, a download of up to
 * 25 MB and an upload. The route that runs it must allow that long.
 */
export const INBOX_MEDIA_DEADLINE_MS = 45_000;

export type InboxFailure = "forbidden" | "failed" | "timeout";

type Db = ReturnType<typeof getAdminClient>["database"];
type Storage = ReturnType<typeof getAdminClient>["storage"];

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

const TIMEOUT = Symbol("timeout");

/** The longest piece of a database error that is logged. */
const LOGGED_MAX = 300;

/**
 * What of a database error may reach the log: its code and its message, cut.
 * Never its `details` or `hint`, which can carry the row that was refused.
 */
export function loggable(detail: unknown): unknown {
  if (detail === null || typeof detail !== "object") return detail;
  const { code, message } = detail as { code?: unknown; message?: unknown };
  const text = (value: unknown) =>
    typeof value === "string" ? value.slice(0, LOGGED_MAX) : undefined;
  return { code: text(code), message: text(message) };
}

export type InboxCall = {
  /** The administrator, from the verified session. */
  admin: AuthContext;
  db: Db;
  /** The storage, for the private bucket of the inbox's files. */
  storage: Storage;
  /** The instant of this call: the one clock. */
  now: Date;
  /**
   * Whether a write was begun and may have landed. Set it to `true` just
   * before a write is sent and back to `false` once the database has answered
   * that it did NOT write; the caller of the door reads it to tell "it was not
   * saved" from "it may have been".
   */
  wrote: boolean;
  /**
   * Waits for `work` within the deadline. A timeout or a throw ends the whole
   * call (`timeout` / `failed`); the value is returned as it came, so the
   * caller can read an error out of it (a duplicate is an answer, not a
   * failure).
   */
  run<T>(step: string, work: PromiseLike<T>): Promise<T>;
  /** `run` for a query: the rows, and a database error ends the call as `failed`. */
  rows(step: string, work: PromiseLike<DbAnswer>): Promise<unknown>;
};

export type InboxRun<T> =
  | { done: true; value: T; wrote: boolean }
  | { done: false; error: InboxFailure; wrote: boolean };

export async function asInboxAdmin<T>(
  accessToken: string | null,
  deadlineMs: number,
  what: string,
  work: (call: InboxCall) => Promise<T>,
  clock: () => Date = () => new Date(),
): Promise<InboxRun<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const up = new Promise<typeof TIMEOUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMEOUT), deadlineMs);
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
    // FIRST, before the client is made, the query built or the input read.
    const admin = await within(
      "the session check",
      requireRole(accessToken, ADMIN_ROLES),
    );
    const client = getAdminClient();
    const call: InboxCall = {
      admin,
      db: client.database,
      storage: client.storage,
      now: clock(),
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
    };
    return { done: true, value: await work(call), wrote };
  } catch (error) {
    if (error instanceof AuthError) {
      return { done: false, error: "forbidden", wrote };
    }
    if (error instanceof Late) {
      console.error(`[inbox] ${what}: ${error.message}`);
      return { done: false, error: "timeout", wrote };
    }
    // The database's own text stays here: it names columns and constraints.
    // Only its code and message: a refused row's `details` print the row
    // itself ("Failing row contains (...)"), and a row of the inbox holds what
    // somebody wrote.
    console.error(
      `[inbox] ${what}: could not finish`,
      error instanceof Broke ? [error.message, loggable(error.detail)] : error,
    );
    return { done: false, error: "failed", wrote };
  } finally {
    clearTimeout(timer);
  }
}
