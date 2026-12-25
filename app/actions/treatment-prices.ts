"use server";

import type { TierPrice } from "@/lib/treatments/prices";
import {
  listPublicTierPrices,
  listUnbookableTreatments,
} from "@/lib/treatments/public-prices";
import { isTreatmentFamily } from "@/lib/treatments/visibility";

/**
 * What the treatments of one service cost, for the one caller that is in the
 * browser: the WebMCP tool that lists the services to an agent
 * (`webmcp-tools.tsx`). The pages do not come through here: they read the same
 * prices on the server and print them in their HTML.
 *
 * Public on purpose (it is what the site shows to anyone) and read-only; what
 * may be asked for and what is answered are in `listPublicTierPrices`.
 */
// react-doctor-disable-next-line react-doctor/server-auth-actions
export async function fetchTreatmentPrices(
  serviceId: string,
): Promise<TierPrice[]> {
  return listPublicTierPrices(serviceId);
}

/**
 * The treatments of one service that cannot be booked from the website (hidden,
 * or switched off for booking), for the same caller: it leaves them out of the
 * list of what can be booked it gives an agent. Public on purpose (the site
 * shows the same by its cards and its buttons); anything that is not one of the
 * services is nothing, and nothing is read. A read that fails leaves out nothing.
 */
// react-doctor-disable-next-line react-doctor/server-auth-actions
export async function fetchUnbookableTreatments(
  serviceId: string,
): Promise<string[]> {
  return isTreatmentFamily(serviceId)
    ? listUnbookableTreatments(serviceId)
    : [];
}
