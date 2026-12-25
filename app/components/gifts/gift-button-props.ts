import { GIFT_SERVICE_IDS, giftableTreatments } from "@/lib/gifts/catalog";
import { giftsShown } from "@/lib/gifts/switch";
import { giftMatches, giftTargetFor } from "./gift-tier";
import { NO_GIFT_BUTTON, type GiftButtonProps } from "./gift-props";

/**
 * Works out, for one treatment page, what its gift button is.
 *
 * SERVER ONLY, because it asks `giftsShown()`: that reads an environment
 * variable the browser does not have, so asked in a client component it would
 * answer "not production" on the live site. The page asks here and passes the
 * plain answer down (`GiftButtonProps`).
 *
 * A treatment that cannot be given (switched off for gifts in the dashboard, or
 * its session type off in Settings) has NO button: it would open the gifts page
 * with nothing chosen, offering something the page does not list. The test is
 * the catalogue's own answer (`giftableTreatments`), so the button and the page
 * can never disagree about what can be given. A catalogue that could not be
 * read is an empty one, and draws no button either, until the page is made
 * again (five minutes at most).
 */
export async function giftButtonProps({
  serviceId,
  titles,
  locale,
  offered,
}: {
  /** The treatment's service (`manual-therapies`…). */
  serviceId: string;
  /** Every name the treatment answers to, in the page's language too. */
  titles: readonly string[];
  locale: "es" | "en";
  /**
   * The service can be booked from the website. A gift is redeemed in a
   * booking, so a service that cannot be booked has no button.
   */
  offered: boolean;
}): Promise<GiftButtonProps> {
  // Nothing is read while the gifts are not shown.
  if (!offered || !GIFT_SERVICE_IDS.includes(serviceId) || !giftsShown()) {
    return NO_GIFT_BUTTON;
  }
  try {
    const giftable = await giftableTreatments(locale);
    if (giftMatches(giftable, serviceId, titles).length === 0) {
      return NO_GIFT_BUTTON;
    }
    const target = giftTargetFor(giftable, serviceId, titles);
    // Sold in two lengths: the button opens the page without choosing one.
    return target
      ? {
          giftsShown: true,
          tierId: target.tierId,
          experience: target.experience,
        }
      : { giftsShown: true };
  } catch {
    // The catalogue never throws; a page must not fail for a button anyway.
    return NO_GIFT_BUTTON;
  }
}
