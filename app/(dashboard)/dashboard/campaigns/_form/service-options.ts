import { bookableServices } from "@/data/services-data";
import { serviceNameIn, type ServiceLocale } from "@/lib/services/service-name";

/**
 * The services an audience can be narrowed to: one list for every step that
 * offers them, each named in the dashboard's language (`bookableServices`
 * holds the English title).
 */
export function serviceOptionsIn(
  locale: ServiceLocale,
): { value: string; label: string }[] {
  return bookableServices.map((service) => ({
    value: service.id,
    label: serviceNameIn(locale, { id: service.id, title: service.title }),
  }));
}

/** The name of a service an audience names by id, in the dashboard's language. */
export function serviceLabelIn(locale: ServiceLocale, id: string): string {
  return serviceNameIn(locale, {
    id,
    title: bookableServices.find((s) => s.id === id)?.title ?? null,
  });
}
