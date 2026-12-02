import { answerHealth } from "@/lib/health";
import { anonProbe } from "@/lib/health-anon-probe";
import { serviceProbe } from "@/lib/health-service-probe";

/**
 * `GET /api/health`: do both database keys and the whole path to the database
 * work? 200 `{ ok: true }`, or 503 `{ ok: false, failed: ["service" | "anon"] }`.
 * What it reads and why: `app/lib/health.ts`.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return answerHealth(request, {
    probes: { service: serviceProbe, anon: anonProbe },
  });
}
