import { unstable_cache } from "next/cache";
import { getAdminClient } from "@/lib/insforge-admin";
import { readGiftables, type GiftTreatment } from "@/lib/gifts/catalog";
import {
  GIFT_CHOICE_CACHE_TAG,
  GIFT_CHOICE_DEFAULT,
  type GiftChoice,
} from "@/lib/gifts/choice";
import { SERVICE_STATES_CACHE_TAG } from "@/lib/services/state";
import { TIER_PRICES_CACHE_TAG } from "@/lib/treatments/prices";
import { TIER_PRICES_REVALIDATE_SECONDS } from "@/lib/treatments/public-prices";
import { readGiftChoiceSetting } from "@/lib/settings/app-settings";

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
 * Kept under the three tags whose changes move the catalogue: the session
 * types' (`tier-prices`: a price, a length, a session type switched on or off),
 * the services' (`service-states`: a service taken off the site or out of
 * booking) and the gifts' own choice (`gifts-choice`: what can be given).
 * Saving any of them in the dashboard drops its tag, and with it the home page.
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
    tags: [
      TIER_PRICES_CACHE_TAG,
      SERVICE_STATES_CACHE_TAG,
      GIFT_CHOICE_CACHE_TAG,
    ],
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

const cachedChoice = unstable_cache(
  async () => {
    const choice = await readGiftChoiceSetting();
    if (choice === null) throw new Error("home gifts read failed");
    return choice.featured;
  },
  ["gifts", "home-choice", "v1"],
  { revalidate: TIER_PRICES_REVALIDATE_SECONDS, tags: [GIFT_CHOICE_CACHE_TAG] },
);

/**
 * The treatments an administrator chose for the band, a place each (null is
 * automatic). Never throws: a read that fails is every place automatic, as the
 * band was before anybody could choose.
 */
export async function homeGiftChoice(): Promise<GiftChoice["featured"]> {
  try {
    return await cachedChoice();
  } catch {
    return GIFT_CHOICE_DEFAULT.featured;
  }
}
