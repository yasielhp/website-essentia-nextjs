import { AuthError, requireRole, type AuthContext } from "@/lib/auth-guard";
import { getAdminClient } from "@/lib/insforge-admin";

/**
 * The one door every dashboard call about gift cards goes through, reads and
 * writes alike: who may ask, one clock for the call, and the three ways a call
 * can go wrong, said the same way everywhere.
 *
 * SERVER ONLY (the admin client, the service key). The team is ADMINISTRATORS
 * AND STAFF (the reception redeems the cards); a partner, a client and a
 * stranger are all the same `forbidden`, so the answer says nothing about which
 * of them it was, and the role is asked of the server (`requireRole` checks the
 * token against the auth service and the role against `profiles`) before
 * anything else is read.
 *
 * THE DATABASE'S OWN TEXT NEVER LEAVES: a refused row prints the row, and a
 * gift's row is two people's names and addresses. A failure is logged by its
 * code alone and answered as a key the screen translates.
 */

export const GIFT_TEAM_ROLES = ["admin", "staff"] as const;

export type TeamFailure = "forbidden" | "failed" | "timeout";

type Db = ReturnType<typeof getAdminClient>["database"];

export type TeamCall = {
  /** The member of the team, from the verified session. */
  team: AuthContext;
  db: Db;
  /**
   * Whether a write was begun and may have landed: set to `true` just before
   * it is sent. A `timeout` after it means "it may or may not have been saved".
   */
  wrote: boolean;
};

export type TeamRun<T> =
  | { done: true; value: T; wrote: boolean }
  | { done: false; error: TeamFailure; wrote: boolean };

const TIMEOUT = Symbol("timeout");

export async function asTeam<T>(
  accessToken: string | null,
  deadlineMs: number,
  what: string,
  work: (call: TeamCall) => Promise<T>,
): Promise<TeamRun<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const up = new Promise<typeof TIMEOUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMEOUT), deadlineMs);
  });
  const call: TeamCall = {
    team: undefined as unknown as AuthContext,
    db: undefined as unknown as Db,
    wrote: false,
  };
  try {
    // `settled` never rejects, so work left behind at the deadline cannot
    // become an unhandled rejection later.
    const settled = (async () => {
      call.team = await requireRole(accessToken, [...GIFT_TEAM_ROLES]);
      call.db = getAdminClient().database;
      return work(call);
    })().then(
      (value) => ({ value }),
      (thrown: unknown) => ({ thrown }),
    );
    const outcome = await Promise.race([settled, up]);
    if (outcome === TIMEOUT) {
      console.error(`[gifts] ${what}: no answer in time`);
      return { done: false, error: "timeout", wrote: call.wrote };
    }
    if ("thrown" in outcome) {
      if (outcome.thrown instanceof AuthError) {
        return { done: false, error: "forbidden", wrote: call.wrote };
      }
      console.error(`[gifts] ${what}: could not finish`);
      return { done: false, error: "failed", wrote: call.wrote };
    }
    return { done: true, value: outcome.value, wrote: call.wrote };
  } finally {
    clearTimeout(timer);
  }
}
