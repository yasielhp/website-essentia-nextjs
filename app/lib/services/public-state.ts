import { unstable_cache } from "next/cache";
import { getAdminClient } from "@/lib/insforge-admin";
import { readServiceStates } from "@/lib/services/read-state";
import {
  ALL_SERVICES_ON,
  SERVICE_STATES_CACHE_TAG,
  isOffered,
  isServiceId,
  isShown,
  type ServiceStates,
} from "@/lib/services/state";

/**
 * Whether each service is on the website and can be booked there, as the
 * public site reads it (the rules are in `state.ts`).
 *
 * SERVER ONLY: it holds the service key's client. The public key cannot make
 * this read: the table's policy lets it see only the rows that are `active`,
 * so it cannot tell a service that is switched off from one with no row. What
 * leaves this module is two booleans per service, which the site shows anyway
 * by what it lists.
 *
 * ONE cached read for the whole site (the layout, the pages, the sitemaps, the
 * files for assistants, the booking form), kept for five minutes under a tag.
 * A switch pressed in Settings does not wait for it: the action drops the tag
 * (`setServiceState`), and with it every prerendered page that used the read.
 * The five minutes are for a change made some other way (straight in the
 * database).
 */

/** How long a read is kept. The pages' own `revalidate` repeats this figure. */
export const SERVICE_STATES_REVALIDATE_SECONDS = 300;

// The key's second part is the shape of the answer, so an entry kept by some
// other build is never handed to this one. The client is made INSIDE the read
// (an `async` one, so whatever goes wrong is a rejection): an environment
// without the key is a failed read, not a crash.
const cachedServiceStates = unstable_cache(
  async () => readServiceStates(getAdminClient().database),
  ["service-states", "snapshot"],
  {
    revalidate: SERVICE_STATES_REVALIDATE_SECONDS,
    tags: [SERVICE_STATES_CACHE_TAG],
  },
);

/**
 * Never throws, and a read that fails hides nothing and blocks nothing: every
 * service is shown and offered, as the site always was. The read throws inside
 * the cache, so "all on" is never stored as the answer to a failure; with an
 * earlier answer kept, that one goes on being served.
 *
 * It is not the last word: the booking form's writes read the database
 * themselves (`readChoice`), and a service that is not offered is refused
 * there whatever a page showed.
 */
export async function listServiceStates(): Promise<ServiceStates> {
  try {
    return await cachedServiceStates();
  } catch {
    return ALL_SERVICES_ON;
  }
}

/** Both answers for one service. Anything that is not one of them is neither. */
export async function publicServiceState(
  serviceId: string,
): Promise<{ shown: boolean; offered: boolean }> {
  if (!isServiceId(serviceId)) return { shown: false, offered: false };
  const state = (await listServiceStates())[serviceId];
  return { shown: isShown(state), offered: isOffered(state) };
}

/** Whether the service's pages exist (they answer 404 while they do not). */
export async function isServiceShown(serviceId: string): Promise<boolean> {
  return (await publicServiceState(serviceId)).shown;
}

/** Whether the service can be booked, and its vouchers bought, on the website. */
export async function isServiceOffered(serviceId: string): Promise<boolean> {
  return (await publicServiceState(serviceId)).offered;
}
