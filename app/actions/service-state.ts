"use server";

import { updateTag } from "next/cache";
import {
  saveServiceStateCore,
  type ServiceStateInput,
  type ServiceStateSaveResult,
} from "@/lib/services/save-state";
import { SERVICE_STATES_CACHE_TAG } from "@/lib/services/state";
import { TIER_PRICES_CACHE_TAG } from "@/lib/treatments/prices";

/**
 * Shows a pressed switch on the public site at once.
 *
 * The site reads the services' states through a cache kept for five minutes
 * (`listServiceStates`), and the pages that use it are prerendered: without
 * this, a service switched off went on being shown, and booked, for up to
 * five minutes. BOTH tags are dropped: the states' own, and the one of the
 * session types' prices, which the same pages, the sitemaps and the files for
 * assistants are also kept under.
 *
 * `updateTag`, not `revalidateTag`: in a Server Action it expires the tag
 * immediately, so the very next visit waits for the new state instead of being
 * served the old one once more. Each in its own try: one that cannot be
 * dropped does not keep the other. Not exported, so it is not an endpoint of
 * its own. It never throws: the switch stands, and the site catches up when
 * the five minutes pass.
 */
function refreshSite(): void {
  try {
    updateTag(SERVICE_STATES_CACHE_TAG);
  } catch {
    // The switch stands; the site catches up when the five minutes pass.
  }
  try {
    updateTag(TIER_PRICES_CACHE_TAG);
  } catch {
    // The same.
  }
}

/**
 * One of a service's two switches, pressed in Settings: «Se puede reservar»
 * (`active`) or «Se ve en la web» (`visible`), saved and told to the site in
 * ONE call.
 *
 * Administrators only, and the rules are in `saveServiceStateCore`: who may
 * write, which service, which switch, and an answer within its deadline
 * whatever the database does. The table is written nowhere else, and never
 * from the browser.
 *
 * The site is told whenever the write landed or may have (an answer of
 * `timeout` after the write was begun). Never throws and never returns the
 * database's text; the error is a key the screen translates.
 */
export async function setServiceState(
  accessToken: string | null,
  input: ServiceStateInput,
): Promise<ServiceStateSaveResult> {
  const { reply, written } = await saveServiceStateCore(accessToken, input);
  if (written) refreshSite();
  return reply;
}
