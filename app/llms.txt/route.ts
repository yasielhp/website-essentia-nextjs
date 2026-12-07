import { buildLlmsTxt } from "@/lib/llms";
import { listAllHiddenTreatments } from "@/lib/treatments/public-prices";
import { listServiceStates } from "@/lib/services/public-state";
import { offeredServiceIds } from "@/lib/services/state";

/**
 * `/llms.txt`, the short index for assistants (`app/lib/llms.ts`).
 *
 * Served from here rather than kept in `public/`: a treatment whose session
 * type is switched off in Settings is left out while it is off, and so is a
 * whole service that cannot be booked from the website (its two switches),
 * and both are read from the database. Rebuilt at most every five minutes, and
 * at once when Settings saves a session type or a service's switch (each
 * drops the tag its read is kept under). Same figure as
 * `TIER_PRICES_REVALIDATE_SECONDS`, as a literal.
 */
export const revalidate = 300;

export async function GET() {
  // Never throws; a read that fails hides nothing.
  const hidden = await listAllHiddenTreatments();
  // The same: with no answer every service is listed.
  const offered = offeredServiceIds(await listServiceStates());
  return new Response(buildLlmsTxt(hidden, offered), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
