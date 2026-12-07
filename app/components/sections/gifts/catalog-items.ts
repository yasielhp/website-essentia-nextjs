import {
  facialTreatments,
  ivProtocols,
  manualTherapyTreatments,
} from "@/data/services-data";
import type { GiftTreatment } from "@/lib/gifts/catalog";
import { sameTreatment } from "@/lib/treatments/match";
import { cardPrice } from "@/lib/treatments/prices";
import type { SupportedLocale } from "@/utils/format";
import { GROUP_ORDER, type GiftCatalogItem } from "./catalog-model";
import { isTierId } from "./gift-links";

/**
 * From what `giftableTreatments` answers to what the page draws. Runs on the
 * SERVER: it writes the prices as text, once, so the browser never formats a
 * figure (see `GiftCatalogItem.priceText`).
 *
 * The rows come from the database through another module, so they are checked
 * rather than trusted: an entry with no usable id, name, length, price or
 * group is left out (a card nobody can pay for is worse than a missing one),
 * a repeated session type is listed once, and a price is never typed here: it
 * is the one the catalogue read, in whole cents.
 */

const GROUPS: readonly string[] = GROUP_ORDER;

const ALL_TREATMENTS: readonly { id: string; title: string }[] = [
  ...manualTherapyTreatments,
  ...facialTreatments,
  ...ivProtocols,
];

/**
 * The id the site's own data gives the treatment a name belongs to
 * (`essentia-signature`), or null when it is nobody's. The match is the one
 * the prices and the booking links use (`sameTreatment`, which knows the old
 * names), so a renamed treatment keeps its words.
 */
export function copyKeyFor(name: string): string | null {
  return (
    ALL_TREATMENTS.find((treatment) => sameTreatment(name, treatment.title))
      ?.id ?? null
  );
}

export function toCatalogItems(
  treatments: readonly GiftTreatment[],
  locale: SupportedLocale,
): GiftCatalogItem[] {
  const seen = new Set<string>();
  const items: GiftCatalogItem[] = [];
  for (const treatment of treatments) {
    const { tierId, name, minutes, priceCents, group } = treatment;
    if (!isTierId(tierId) || seen.has(tierId)) continue;
    if (typeof name !== "string" || name.trim() === "") continue;
    if (!Number.isInteger(minutes) || minutes <= 0) continue;
    if (!Number.isInteger(priceCents) || priceCents <= 0) continue;
    if (!GROUPS.includes(group)) continue;
    seen.add(tierId);
    items.push({
      tierId,
      name: name.trim(),
      group,
      minutes,
      priceCents,
      priceText: cardPrice(priceCents / 100, locale),
      copyKey: copyKeyFor(name),
    });
  }
  // By group, then in the order the catalogue gave: a stable sort.
  return items
    .map((item, index) => ({ item, index }))
    .sort(
      (a, b) =>
        GROUPS.indexOf(a.item.group) - GROUPS.indexOf(b.item.group) ||
        a.index - b.index,
    )
    .map(({ item }) => item);
}
