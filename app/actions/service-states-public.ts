"use server";

import { listServiceStates } from "@/lib/services/public-state";
import type { ServiceStates } from "@/lib/services/state";

/**
 * Whether each service is on the website and can be booked there, for the one
 * caller that is in the browser and asks when it is used: the WebMCP tools
 * that tell an agent what the centre offers (`webmcp-tools.tsx`). The pages and
 * the booking form do not come through here: the site's layout reads the same
 * states on the server and hands them down.
 *
 * Public on purpose (the site shows the same by what it lists), read-only and
 * with no input: there is nothing to ask for but the three services' two
 * booleans. Never throws: a read that fails is every service on
 * (`listServiceStates`).
 */
// react-doctor-disable-next-line react-doctor/server-auth-actions
export async function fetchServiceStates(): Promise<ServiceStates> {
  return listServiceStates();
}
