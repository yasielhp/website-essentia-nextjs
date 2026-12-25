import { buildLlmsTxt } from "@/lib/llms";
import { listAllUnbookableTreatments } from "@/lib/treatments/public-prices";
import { listServiceStates } from "@/lib/services/public-state";
import { offeredServiceIds } from "@/lib/services/state";

/**
 * `/llms.txt`, the short index for assistants (`app/lib/llms.ts`).
 *
 * Served from here rather than kept in `public/`: a treatment whose session
 * type is switched off in Settings, or cannot be booked from the website, is
 * left out while it is so, and so is a service with none that can, and both
 * are read from the database. Rebuilt at most every five minutes, and
 * at once when Settings saves a session type (it drops the tag both
 * reads are kept under). Same figure as
 * `TIER_PRICES_REVALIDATE_SECONDS`, as a literal.
 */
export const revalidate = 300;

export async function GET() {
  // What cannot be booked online is left out, hidden or not. Never throws; a
  // read that fails leaves nothing out.
  const hidden = await listAllUnbookableTreatments();
  // The same: with no answer every service is listed.
  const offered = offeredServiceIds(await listServiceStates());
  return new Response(buildLlmsTxt(hidden, offered), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
