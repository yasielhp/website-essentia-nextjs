import type { GiftTreatment } from "@/lib/gifts/catalog";
import { HOME_GIFTS_LIMIT } from "@/lib/gifts/choice";

/**
 * The groups a treatment can be in. Taken from the catalogue's own type
 * rather than imported by name: the contract lists `GiftTreatment` and
 * `giftableTreatments` as what the catalogue exports, and nothing else.
 */
export type GiftGroup = GiftTreatment["group"];

/**
 * The gifts catalogue as the page draws it. Pure and browser-safe: the
 * treatments are read on the server (`giftableTreatments`), turned into these
 * items there (`toCatalogItems`, with every price already written as text) and
 * handed to the browser, which only chooses.
 */

/** The order the groups are listed in, wherever they are. */
export const GROUP_ORDER: readonly GiftGroup[] = [
  "facial",
  "body",
  "experience",
  "iv",
];

/** One treatment that can be given, ready to draw. */
export type GiftCatalogItem = {
  /** The session type's id: what the checkout is asked for. */
  tierId: string;
  /** Its service (`manual-therapies`), and what it is called in an address. */
  serviceId: string;
  /**
   * The treatment's id in the site's data (`espira`), as the booking links
   * carry it; with its minutes when it is sold in several lengths
   * (`espira-60`), and made from its name when the site has no such treatment.
   */
  slug: string;
  /** Its name, in the page's language. */
  name: string;
  group: GiftGroup;
  minutes: number;
  /**
   * Its price in whole cents, the figure the page showed: the checkout is told
   * it (`expectedPriceCents`) and refuses to charge anything else. It is never
   * drawn from here (see `priceText`); it only travels back to the server.
   */
  priceCents: number;
  /**
   * Its price as text (`350 €`), made once on the server. The browser never
   * formats a price: two engines can disagree on a space and React would
   * throw the server's markup away.
   */
  priceText: string;
  /**
   * The treatment's id in the site's own data when it is one the copy has
   * words for (`card.copy.<id>.*`), else null: a treatment with no words of
   * its own is drawn without a phrase rather than with an invented one.
   */
  copyKey: string | null;
  /** The picture its own page has, or null when the site has none for it. */
  image: string | null;
};

/** The groups that have at least one treatment, in the fixed order. */
export function groupsPresent(items: readonly GiftCatalogItem[]): GiftGroup[] {
  return GROUP_ORDER.filter((group) =>
    items.some((item) => item.group === group),
  );
}

/**
 * The few treatments the home page shows, taken in turns from each group
 * (a facial, a body treatment, an experience, then a second facial…) so the
 * band shows the range rather than the first three of one group. Inside a
 * group the catalogue's own order is kept; the result is in group order.
 */
export function pickHomeGifts(
  items: readonly GiftCatalogItem[],
  limit: number = HOME_GIFTS_LIMIT,
): GiftCatalogItem[] {
  const queues = GROUP_ORDER.map((group) =>
    items.filter((item) => item.group === group),
  );
  const picked: GiftCatalogItem[] = [];
  for (let round = 0; picked.length < limit; round++) {
    const turn = queues.flatMap((queue) =>
      round < queue.length ? [queue[round]!] : [],
    );
    if (turn.length === 0) break;
    picked.push(...turn.slice(0, limit - picked.length));
  }
  return GROUP_ORDER.flatMap((group) =>
    picked.filter((item) => item.group === group),
  );
}

/**
 * What the band shows once an administrator has chosen: each chosen treatment
 * in its place, and in the automatic places, or where the chosen one is not on
 * sale any more, one of the rest as `pickHomeGifts` takes them. A treatment is
 * never drawn twice.
 */
export function featuredHomeGifts(
  items: readonly GiftCatalogItem[],
  featured: readonly (string | null)[],
): GiftCatalogItem[] {
  const chosen = featured.map(
    (id) => items.find((item) => item.tierId === id) ?? null,
  );
  // Asked for as many as there are places to fill, so they are of different
  // groups wherever that can be.
  const rest = pickHomeGifts(
    items.filter((item) => !chosen.includes(item)),
    chosen.filter((item) => item === null).length,
  );
  return chosen
    .map((item) => item ?? rest.shift())
    .filter((item) => item !== undefined);
}
