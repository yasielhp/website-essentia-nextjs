import { getAdminClient } from "@/lib/insforge-admin";

/**
 * How long a row of `auth_events` (an address, an IP, a browser and the outcome
 * of a sign-in, a code request or a lock) is kept. The Privacy Policy states
 * this figure: change both together.
 *
 * Nothing that reads the table looks back further than minutes (the attempt
 * window, the lock, the code requests: `auth-security.ts`), so a year is a
 * record for investigating an account's history, not a working need. Before
 * 2026-12-06 the table was never deleted from, which the storage limitation
 * principle (GDPR art. 5.1.e) does not allow.
 */
export const AUTH_EVENTS_RETENTION_DAYS = 365;

/** The instant before which a row is deleted. */
export function authEventsCutoff(now: Date): string {
  return new Date(
    now.getTime() - AUTH_EVENTS_RETENTION_DAYS * 86_400_000,
  ).toISOString();
}

/**
 * Deletes the rows older than the retention. Best effort: logged, never
 * thrown, so the cron that calls it keeps doing its own job.
 */
export async function purgeOldAuthEvents(
  now: Date = new Date(),
): Promise<{ ok: boolean }> {
  try {
    const { error } = await getAdminClient()
      .database.from("auth_events")
      .delete()
      .lt("created_at", authEventsCutoff(now));
    if (error) {
      console.error("[auth-events-retention] purge failed:", error.message);
      return { ok: false };
    }
    return { ok: true };
  } catch (error) {
    console.error(
      "[auth-events-retention] purge failed:",
      error instanceof Error ? error.message : "unknown",
    );
    return { ok: false };
  }
}

/** A day is far past the half hour the public form counts back. */
const PUBLIC_HOLDS_RETENTION_MS = 86_400_000;

/** Empties the public form's shared brake (`public_holds`). Best effort. */
export async function purgeOldHolds(now: Date = new Date()): Promise<void> {
  try {
    const { error } = await getAdminClient()
      .database.from("public_holds")
      .delete()
      .lt(
        "created_at",
        new Date(now.getTime() - PUBLIC_HOLDS_RETENTION_MS).toISOString(),
      );
    if (error) console.error("[public-holds] purge failed:", error.message);
  } catch (error) {
    console.error(
      "[public-holds] purge failed:",
      error instanceof Error ? error.message : "unknown",
    );
  }
}
