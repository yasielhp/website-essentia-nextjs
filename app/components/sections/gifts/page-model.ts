import type { GiftTreatment } from "@/lib/gifts/catalog";
import {
  DELIVERY_HOUR_CANARY,
  GIFT_VALID_MONTHS,
  giftExpiry,
} from "@/lib/gifts/rules";
import { deliverOnBounds } from "@/lib/gifts/schema";
import {
  formatLongDate,
  TIME_ZONE,
  type SupportedLocale,
} from "@/utils/format";
import { toCatalogItems } from "./catalog-items";
import type { GiftCatalogItem } from "./catalog-model";
import {
  GIFT_RESULT_PARAM,
  GIFT_TIER_PARAM,
  noticeFromSearch,
  tierFromSearch,
  type GiftNotice,
} from "./gift-links";

/**
 * Everything the gifts page works out on the SERVER before it draws: the cards
 * (with their prices written), which one `?tier=` chose, the notice `?gift=`
 * asks for, how long a card lasts and the days a delivery can be set for.
 *
 * The clock is handed in, so the same inputs always give the same page and a
 * test can say what it shows on any day. Nothing here is typed: the validity
 * is `GIFT_VALID_MONTHS` and the last day is `giftExpiry` of today, so the one
 * constant that changes the validity changes what the buyer is told.
 */

/**
 * The calendar day of what `giftExpiry` answers, as `YYYY-MM-DD`: it answers
 * a day, or an instant, and either is read on the Canary calendar (where the
 * card is redeemed). Anything else is null, and the page then says nothing of
 * the day rather than something wrong.
 */
export function expiryDay(value: unknown): string | null {
  if (typeof value === "string") {
    const day = /^(\d{4}-\d{2}-\d{2})/.exec(value)?.[1];
    return day ?? null;
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toLocaleDateString("en-CA", { timeZone: TIME_ZONE });
  }
  return null;
}

/** The hour a scheduled card goes out from, as the buyer reads it (`08:00`). */
export function deliveryTime(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

export type GiftsPageModel = {
  items: GiftCatalogItem[];
  initialTierId: string | null;
  notice: GiftNotice | null;
  expiry: { months: number; date: string } | null;
  bounds: { min: string; max: string };
  deliveryTime: string;
};

export function buildGiftsPageModel({
  treatments,
  locale,
  now,
  search,
}: {
  treatments: readonly GiftTreatment[];
  locale: SupportedLocale;
  now: Date;
  search: { [GIFT_RESULT_PARAM]?: unknown; [GIFT_TIER_PARAM]?: unknown };
}): GiftsPageModel {
  const items = toCatalogItems(treatments, locale);
  const day = expiryDay(giftExpiry(now));
  const { min, max } = deliverOnBounds(now);
  return {
    items,
    initialTierId: tierFromSearch(search[GIFT_TIER_PARAM], items),
    notice: noticeFromSearch(search[GIFT_RESULT_PARAM]),
    expiry: day
      ? { months: GIFT_VALID_MONTHS, date: formatLongDate(day, locale) }
      : null,
    bounds: { min, max },
    deliveryTime: deliveryTime(DELIVERY_HOUR_CANARY),
  };
}
