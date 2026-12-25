import { buildLlmsFullTxt } from "@/lib/llms";
import { listAllUnbookableTreatments } from "@/lib/treatments/public-prices";
import { listServiceStates } from "@/lib/services/public-state";
import { offeredServiceIds } from "@/lib/services/state";

/**
 * `/llms-full.txt`, every treatment with its description (`app/lib/llms.ts`).
 * Served from here, like `/llms.txt`, so a treatment whose session type is
 * switched off is left out while it is off, and so is a service that cannot
 * be booked from the website. Same five minutes, same tags.
 */
export const revalidate = 300;

export async function GET() {
  // What cannot be booked online is left out, hidden or not. Never throws; a
  // read that fails leaves nothing out.
  const hidden = await listAllUnbookableTreatments();
  // The same: with no answer every service is listed.
  const offered = offeredServiceIds(await listServiceStates());
  return new Response(buildLlmsFullTxt(hidden, offered), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
