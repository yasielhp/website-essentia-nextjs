import { insforgePublic } from "@/lib/insforge-public";
import type { Probe } from "@/lib/health";

/**
 * The health check's read with the PUBLIC key: one ACTIVE row of
 * `service_settings`, which the table's policy lets everybody read (migration
 * `20261124_service_tiers_and_settings_rls`). The client is made when the read
 * starts, so a missing variable is a failed read and not a crash. It lives apart
 * from `health-service-probe.ts`; see `app/lib/health.ts` for why.
 */
export const anonProbe: Probe = (signal) =>
  insforgePublic.database
    .from("service_settings")
    .select("id")
    .eq("active", true)
    .limit(1)
    .abortSignal(signal);
