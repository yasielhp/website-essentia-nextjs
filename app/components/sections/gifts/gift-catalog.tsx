"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Check } from "lucide-react";
import { Button } from "@components/ui/button";
import {
  effectiveFilter,
  filterItems,
  groupsPresent,
  showsFilters,
  type GiftCatalogItem,
  type GiftFilter,
} from "./catalog-model";

/** One green card of the catalogue: the maquette of the source's page 5. */
function CatalogCard({
  item,
  chosen,
  onChoose,
}: {
  item: GiftCatalogItem;
  chosen: boolean;
  onChoose: (tierId: string) => void;
}) {
  const t = useTranslations("gifts.catalog");
  const tCard = useTranslations("gifts.card");
  const copy = item.copyKey ? `copy.${item.copyKey}` : null;
  const phrase =
    copy && tCard.has(`${copy}.phrase`) ? tCard(`${copy}.phrase`) : null;

  return (
    <article
      className={`bg-petroleum-700 text-sand-50 flex h-full flex-col items-center gap-3 rounded-2xl px-6 py-8 text-center ring-2 transition-shadow ${
        chosen ? "ring-petroleum-300" : "ring-transparent"
      }`}
    >
      <p className="font-display text-2xl tracking-wide">{tCard("brand")}</p>
      <p className="text-sand-500 text-xs tracking-[0.3em] uppercase">
        {tCard("label")}
      </p>
      <h3 className="font-display mt-2 text-2xl text-balance">{item.name}</h3>
      {phrase && <p className="text-sand-100 text-sm text-balance">{phrase}</p>}
      <p className="text-sand-500 mt-auto pt-3 text-sm tracking-wide">
        {t("meta", { minutes: item.minutes, price: item.priceText })}
      </p>
      <Button
        variant="white"
        size="md"
        aria-pressed={chosen}
        onClick={() => onChoose(item.tierId)}
      >
        {chosen && <Check size={14} aria-hidden />}
        {chosen ? t("chosen") : t("choose")}
      </Button>
    </article>
  );
}

/**
 * Every treatment that can be given, as cards, with the filters of the source
 * (facials, body, experiences). Nothing in it is typed: the names, lengths and
 * prices are the catalogue's, and a filter whose group is empty is not drawn
 * (the experiences are off while their session type is).
 */
export function GiftCatalog({
  items,
  chosenId,
  onChoose,
}: {
  items: GiftCatalogItem[];
  chosenId: string | null;
  onChoose: (tierId: string) => void;
}) {
  const t = useTranslations("gifts.catalog");
  const [wanted, setWanted] = useState<GiftFilter>("all");
  const filter = effectiveFilter(items, wanted);
  const shown = filterItems(items, filter);
  const filters: GiftFilter[] = ["all", ...groupsPresent(items)];

  return (
    <div className="flex flex-col gap-8">
      {showsFilters(items) && (
        <div
          role="group"
          aria-label={t("filters.label")}
          className="flex flex-wrap justify-center gap-2"
        >
          {filters.map((option) => {
            const active = option === filter;
            return (
              <button
                key={option}
                type="button"
                aria-pressed={active}
                onClick={() => setWanted(option)}
                className={`rounded-full border px-4 py-1.5 text-sm transition-colors ${
                  active
                    ? "border-petroleum-700 bg-petroleum-700 text-white"
                    : "border-sand-300 text-petroleum-500 hover:border-petroleum-500 bg-white"
                }`}
              >
                {t(`filters.${option}`)}
              </button>
            );
          })}
        </div>
      )}
      <ul className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((item) => (
          <li key={item.tierId}>
            <CatalogCard
              item={item}
              chosen={item.tierId === chosenId}
              onChoose={onChoose}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
