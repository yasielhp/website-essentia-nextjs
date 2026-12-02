import { getAdminClient } from "@/lib/insforge-admin";
import type { Probe } from "@/lib/health";

/**
 * The health check's reads with the SERVICE key, both must pass:
 *  - one row of `service_settings` (the database path, RLS bypass included);
 *  - the auth server's ADMIN list of users, one per page: only the service key
 *    may call it (a public key, or one pasted into the wrong slot, is refused
 *    with 401 or 403), which is what tells the two keys apart: both can read
 *    the active rows of `service_settings`.
 * The client is made INSIDE the function, so a missing variable is a failed
 * read (caught by `runProbe`) and not a crash. Server only. It lives apart from
 * `health-anon-probe.ts`; see `app/lib/health.ts` for why.
 */
export const serviceProbe: Probe = async (signal) => {
  const admin = getAdminClient();
  const [rows, users] = await Promise.all([
    admin.database
      .from("service_settings")
      .select("id")
      .limit(1)
      .abortSignal(signal),
    admin.auth.admin.listUsers({ page: 1, perPage: 1 }),
  ]);
  if (rows.error) return rows;
  if (users.error) return { data: null, error: users.error };
  return rows;
};
