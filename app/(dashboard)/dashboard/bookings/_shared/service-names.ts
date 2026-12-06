import { serviceNameIn, type ServiceLocale } from "@/lib/services/service-name";

/**
 * The services of a booking form as the picker SHOWS them: each named in the
 * dashboard's language (`service_settings.title` is English), manual therapies
 * first (most bookings are for it) and the rest by that name, so the list does
 * not reshuffle as services are added.
 *
 * Display only: the form keeps its own copies, whose stored title is what a
 * save writes (`service_title`), and the picker hands back nothing but the id.
 */
export function pickerServicesIn<T extends { id: string; title: string }>(
  locale: ServiceLocale,
  services: readonly T[],
): T[] {
  return services
    .map((service) => shownServiceIn(locale, service))
    .toSorted((a, b) => {
      if (a.id === "manual-therapies") return -1;
      if (b.id === "manual-therapies") return 1;
      return a.title.localeCompare(b.title);
    });
}

/** One service, its title in `locale`. */
export function shownServiceIn<T extends { id: string; title: string }>(
  locale: ServiceLocale,
  service: T,
): T {
  return {
    ...service,
    title: serviceNameIn(locale, { id: service.id, title: service.title }),
  };
}
