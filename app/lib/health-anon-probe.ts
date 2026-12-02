import { insforgePublic } from "@/lib/insforge-public";
import type { Probe } from "@/lib/health";

/**
 * The `role` claim of a JWT key, read without verifying anything, or null when
 * the key is not a JWT (an opaque key says nothing about itself) or has no
 * role. Supabase's `anon` and `service_role` keys are JWTs whose `role` is the
 * database role they act as.
 */
export function keyRole(key: string | undefined): string | null {
  const part = key?.split(".")[1];
  if (!part) return null;
  try {
    const claims = JSON.parse(
      Buffer.from(part, "base64url").toString("utf8"),
    ) as { role?: unknown };
    return typeof claims.role === "string" ? claims.role : null;
  } catch {
    return null;
  }
}

/**
 * The health check's read with the PUBLIC key: one ACTIVE row of
 * `service_settings`, which the table's policy lets everybody read (migration
 * `20261124_service_tiers_and_settings_rls`). The client is made when the read
 * starts, so a missing variable is a failed read and not a crash. It lives apart
 * from `health-service-probe.ts`; see `app/lib/health.ts` for why.
 *
 * It also refuses a public key that is not an `anon` key. The service-role key
 * passes every read this probe could make (it bypasses row level security), and
 * pasted into `NEXT_PUBLIC_SUPABASE_ANON_KEY` it would be inlined into the
 * JavaScript every visitor downloads: the worst mistake this setting allows,
 * and one nothing else would show (seen against a real stack: the route
 * answered 200). A key that is not a JWT is not judged.
 */
export const anonProbe: Probe = (signal) => {
  const role = keyRole(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  if (role !== null && role !== "anon") {
    return Promise.resolve({
      data: null,
      error: {
        message: `NEXT_PUBLIC_SUPABASE_ANON_KEY is a "${role}" key, not an anon key`,
      },
    });
  }
  return insforgePublic.database
    .from("service_settings")
    .select("id")
    .eq("active", true)
    .limit(1)
    .abortSignal(signal);
};
