import { serviceNameIn, type ServiceLocale } from "@/lib/services/service-name";

/**
 * The description of a service in the dashboard's language, or undefined when
 * there is none in it (`useServiceDescriber` reads the public booking flow's
 * own words, `booking.serviceStep.services.<id>.description`).
 */
export type DescribeService = (id: string) => string | undefined;

/**
 * The services of a booking form as the picker SHOWS them: each named in the
 * dashboard's language (`service_settings.title` is English) and described in
 * it (`bookableServices` describes them in English only), manual therapies
 * first (most bookings are for it) and the rest by that name, so the list does
 * not reshuffle as services are added.
 *
 * Display only: the form keeps its own copies, whose stored title is what a
 * save writes (`service_title`), and the picker hands back nothing but the id.
 */
export function pickerServicesIn<
  T extends { id: string; title: string; description?: string },
>(
  locale: ServiceLocale,
  services: readonly T[],
  describe?: DescribeService,
): T[] {
  return services
    .map((service) => shownServiceIn(locale, service, describe))
    .toSorted((a, b) => {
      if (a.id === "manual-therapies") return -1;
      if (b.id === "manual-therapies") return 1;
      return a.title.localeCompare(b.title);
    });
}

/**
 * One service, its title in `locale` and, with `describe`, its description in
 * that language. A service with no description in it shows none: never the
 * English one on a Spanish screen.
 */
export function shownServiceIn<
  T extends { id: string; title: string; description?: string },
>(locale: ServiceLocale, service: T, describe?: DescribeService): T {
  const shown: T = {
    ...service,
    title: serviceNameIn(locale, { id: service.id, title: service.title }),
  };
  return describe ? { ...shown, description: describe(service.id) } : shown;
}
