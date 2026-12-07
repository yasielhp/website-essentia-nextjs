import { giftableTreatments } from "@/lib/gifts/catalog";
import { giftsShown } from "@/lib/gifts/switch";
import { giftTargetFor } from "./gift-tier";
import { NO_GIFT_BUTTON, type GiftButtonProps } from "./gift-props";

/**
 * Works out, for one treatment page, what its gift button is.
 *
 * SERVER ONLY, because it asks `giftsShown()`: that reads an environment
 * variable the browser does not have, so asked in a client component it would
 * answer "not production" on the live site. The page asks here and passes the
 * plain answer down (`GiftButtonProps`).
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
  if (!offered || !giftsShown()) return NO_GIFT_BUTTON;
  try {
    const target = giftTargetFor(
      await giftableTreatments(locale),
      serviceId,
      titles,
    );
    return target
      ? {
          giftsShown: true,
          tierId: target.tierId,
          experience: target.experience,
        }
      : { giftsShown: true };
  } catch {
    // The catalogue never throws; a page must not fail for a button anyway.
    return { giftsShown: true };
  }
}
