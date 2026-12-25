import type { getAdminClient } from "@/lib/insforge-admin";
import {
  SERVICE_IDS,
  isMissingVisibleColumn,
  isServiceId,
  stateOfRow,
  toServiceStates,
  withSessions,
  type ServiceState,
  type ServiceStates,
} from "@/lib/services/state";

type Db = ReturnType<typeof getAdminClient>["database"];

/**
 * The states of the services, read from `service_settings` and from the
 * switches of their session types: the reads themselves, with the database
 * handed in so they are tested without one.
 *
 * THE COLUMN MAY NOT BE THERE. `visible` is added by
 * `20261207_service_settings_visible`, and the code is deployed around the
 * time that migration is applied. A read refused because the column does not
 * exist (`isMissingVisibleColumn`) is asked again without it, and every
 * service is then shown, as every service was before the column.
 *
 * WHICH KEY. The public site's cached read hands in the SERVICE key's client:
 * both tables' policies let the public key see only the rows that are `active`
 * (migration `20261124_service_tiers_and_settings_rls`), so with it a service
 * that is switched off would be a missing row, which is read as "shown and
 * offered".
 *
 * Reads only: nothing in the code writes `service_settings`.
 */

const WITH_VISIBLE = "id, active, visible";
const BEFORE_VISIBLE = "id, active";

type Answer = { data: unknown; error: unknown };

/**
 * The states of the three services. A service with no row is shown and
 * offered. A database that cannot be read THROWS rather than answering "all
 * on": the caller keeps the answer for a few minutes, and "could not ask" must
 * not be kept as an answer. The error carries no text of the database's.
 */
export async function readServiceStates(db: Db): Promise<ServiceStates> {
  let read: Answer;
  try {
    read = await db
      .from("service_settings")
      .select(WITH_VISIBLE)
      .in("id", [...SERVICE_IDS]);
    if (read.error && isMissingVisibleColumn(read.error)) {
      read = await db
        .from("service_settings")
        .select(BEFORE_VISIBLE)
        .in("id", [...SERVICE_IDS]);
    }
  } catch {
    throw new Error("service states: the read failed");
  }
  if (read.error) throw new Error("service states: the read failed");
  return toServiceStates(read.data);
}

/**
 * The same with what each service's session types say (`withSessions`): what
 * the public site goes by. Throws like the read above, and for the same reason.
 */
export async function readPublicServiceStates(db: Db): Promise<ServiceStates> {
  const sessions = async (): Promise<Answer> =>
    db
      .from("service_tiers")
      .select("service_id, active, bookable")
      .in("service_id", [...SERVICE_IDS]);
  const [states, read] = await Promise.all([
    readServiceStates(db),
    sessions().catch(() => null),
  ]);
  if (!read || read.error || !Array.isArray(read.data)) {
    throw new Error("service states: the read failed");
  }
  return withSessions(states, read.data);
}

/**
 * ONE service's own row, for the callers that DECIDE (the booking form's
 * writes, the link that resumes a booking): they read the database themselves,
 * every time, and do not go by what the site has kept. They check the session
 * type's own switches beside it.
 *
 * `null` when the service is not one of the three or has no row; `"failed"`
 * when the database did not answer. Never throws.
 */
export async function readServiceState(
  db: Db,
  serviceId: unknown,
): Promise<ServiceState | null | "failed"> {
  if (!isServiceId(serviceId)) return null;
  try {
    let read: Answer = await db
      .from("service_settings")
      .select(WITH_VISIBLE)
      .eq("id", serviceId)
      .maybeSingle();
    if (read.error && isMissingVisibleColumn(read.error)) {
      read = await db
        .from("service_settings")
        .select(BEFORE_VISIBLE)
        .eq("id", serviceId)
        .maybeSingle();
    }
    if (read.error) return "failed";
    const row = read.data;
    if (!row || typeof row !== "object") return null;
    return stateOfRow(row);
  } catch {
    return "failed";
  }
}
