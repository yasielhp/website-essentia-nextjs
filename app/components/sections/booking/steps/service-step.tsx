"use client";

import { useTranslations } from "next-intl";
import { bookableServices, type BookableService } from "@/data/services-data";
import {
  ServicePicker,
  type ServicePickerOption,
} from "@/components/ui/service-picker";
import { useServiceStates } from "@/components/service-states";
import { offeredServiceIds } from "@/lib/services/state";
import { offeredServices } from "../booking-state";

/**
 * The public step wraps the shared picker with translated copy.
 *
 * Titles and descriptions come from the `booking.serviceStep` namespace rather
 * than from `bookableServices`, whose English strings are what the dashboard
 * shows. The picker itself is presentation only, so each surface keeps its own
 * source of words.
 *
 * Only the services that can be booked from the website are listed (their two
 * switches in Settings, read by the site's layout on the server): one switched
 * off is not offered here, and the last step refuses it whatever was sent.
 * With none on offer there is nothing to pick, and the step says that online
 * booking is not available right now.
 */
export function ServiceStep({
  selected,
  onSelect,
}: {
  selected: BookableService | null;
  onSelect: (s: BookableService | null) => void;
}) {
  const t = useTranslations("booking.serviceStep");
  const tCommon = useTranslations("common");
  const services = offeredServices(offeredServiceIds(useServiceStates()));

  const options: ServicePickerOption[] = services.map((s) => ({
    id: s.id,
    title: t(`services.${s.id}.title`),
    description: t(`services.${s.id}.description`),
    category: s.category,
    image: s.image,
  }));

  const labels = {
    placeholder: t("placeholder"),
    modalTitle: t("modalTitle"),
    close: t("close"),
    sections: [
      { category: "wellness", label: t("wellness") },
      { category: "medicine", label: t("medicine") },
    ],
  };

  if (options.length === 0) {
    return (
      <p
        role="status"
        className="bg-sand-100 text-petroleum-600 rounded-xl px-4 py-3 text-sm"
      >
        {tCommon("noOnlineBooking")}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-petroleum-400 text-sm">{t("label")}</p>
      <ServicePicker
        options={options}
        selected={options.find((o) => o.id === selected?.id) ?? null}
        onSelect={(option) =>
          onSelect(bookableServices.find((s) => s.id === option.id) ?? null)
        }
        labels={labels}
      />
    </div>
  );
}
