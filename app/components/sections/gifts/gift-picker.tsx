"use client";

import { useTranslations } from "next-intl";
import {
  ServicePicker,
  type ServicePickerOption,
} from "@/components/ui/service-picker";
import { groupsPresent, type GiftCatalogItem } from "./catalog-model";

/**
 * Which treatment is given, chosen with the booking page's own selector: one
 * button that opens the list, each treatment with its picture, its length and
 * its price, under its group (facials, body, experiences). Nothing in it is
 * typed: the names, lengths and prices are the catalogue's, and a group with
 * nothing on offer has no heading.
 */
export function GiftPicker({
  items,
  chosenId,
  onChoose,
}: {
  items: GiftCatalogItem[];
  chosenId: string | null;
  onChoose: (tierId: string) => void;
}) {
  const t = useTranslations("gifts.catalog");
  const options: ServicePickerOption[] = items.map((item) => ({
    id: item.tierId,
    title: item.name,
    description: t("meta", { minutes: item.minutes, price: item.priceText }),
    category: item.group,
    image: item.image ?? undefined,
  }));

  return (
    <ServicePicker
      options={options}
      selected={options.find((option) => option.id === chosenId) ?? null}
      onSelect={(option) => onChoose(option.id)}
      labels={{
        placeholder: t("placeholder"),
        modalTitle: t("placeholder"),
        close: t("close"),
        sections: groupsPresent(items).map((group) => ({
          category: group,
          label: t(`groups.${group}`),
        })),
      }}
    />
  );
}
