import { treatmentImage } from "@/components/sections/gifts/catalog-items";
import { GROUP_ORDER } from "@/components/sections/gifts/catalog-model";
import type { ServicePickerOption } from "@/components/ui/service-picker";
import type { GiftTreatment } from "@/lib/gifts/catalog";
import { formatPrice } from "@/utils/format";
import { fill, type GiftCopy } from "./copy";

/**
 * What can be given, as the selector of «Nueva reserva» takes it: where a card
 * is made and where its treatment is changed.
 */

export const treatmentText = (
  item: GiftTreatment,
  copy: GiftCopy,
  locale: "es" | "en",
) =>
  fill(copy.form.treatmentMeta, {
    minutes: item.minutes,
    price: formatPrice(item.priceCents / 100, locale),
  });

export const treatmentOptions = (
  treatments: readonly GiftTreatment[],
  copy: GiftCopy,
  locale: "es" | "en",
): ServicePickerOption[] =>
  treatments.map((item) => ({
    id: item.tierId,
    title: item.name,
    description: treatmentText(item, copy, locale),
    category: item.group,
    image: treatmentImage(item.name) ?? undefined,
  }));

export const treatmentPickerLabels = (copy: GiftCopy) => ({
  placeholder: copy.form.treatmentPlaceholder,
  modalTitle: copy.form.treatmentModal,
  close: copy.form.close,
  sections: GROUP_ORDER.map((group) => ({
    category: group,
    label: copy.form.groups[group],
  })),
});
