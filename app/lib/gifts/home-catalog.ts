import { unstable_cache } from "next/cache";
import { getAdminClient } from "@/lib/insforge-admin";
import { readGiftables, type GiftTreatment } from "@/lib/gifts/catalog";
import { SERVICE_STATES_CACHE_TAG } from "@/lib/services/state";
import { TIER_PRICES_CACHE_TAG } from "@/lib/treatments/prices";
import { TIER_PRICES_REVALIDATE_SECONDS } from "@/lib/treatments/public-prices";

/**
 * The giftable treatments the HOME PAGE shows under «Regala Essentia»: SERVER
 * ONLY (the service key's client, as the gifts page reads them).
 *
 * Unlike the gifts page and the checkout, this read is CACHED: the home page is
 * prerendered, and a live read would make it dynamic for every visitor. It
 * decides nothing about money: each card is a link to the gifts page, which
 * reads the catalogue live (`giftableTreatments`), and the checkout charges
 * only what it reads itself (`findGiftableTier`). A card can at worst be five
 * minutes out of date, and the gifts page then shows what is really on offer.
 *
 * Kept under the two tags whose changes move the catalogue: the session types'
 * (`tier-prices`: a price, a length, a session type switched on or off) and the
 * services' (`service-states`: a service taken off the site or out of
 * booking). Saving either in Settings drops the tag, and with it the home page.
 */

// The client is made INSIDE the read, so an environment without the key is a
// failed read, not a crash. A failure THROWS inside the cache, so "nothing to
// give" is never stored as the answer to one; with an earlier answer kept,
// that one goes on being served. The key's last part is the answer's shape.
const cachedGiftables = unstable_cache(
  async (locale: "es" | "en") => {
    const list = await readGiftables(getAdminClient().database, locale);
    if (list === null) throw new Error("gift catalogue read failed");
    return list;
  },
  ["gifts", "home-giftables", "v1"],
  {
    revalidate: TIER_PRICES_REVALIDATE_SECONDS,
    tags: [TIER_PRICES_CACHE_TAG, SERVICE_STATES_CACHE_TAG],
  },
);

/**
 * Never throws: a read that fails is an empty list, and the section is drawn
 * with its words and its button to the gifts page, without cards. The locale
 * is checked BEFORE the cache is asked (it is part of the key).
 */
export async function homeGiftTreatments(
  locale: string,
): Promise<GiftTreatment[]> {
  try {
    return await cachedGiftables(locale === "es" ? "es" : "en");
  } catch {
    return [];
  }
}
