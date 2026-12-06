/**
 * A service's name in the language of whoever reads it.
 *
 * `bookings.service_title` and `service_settings.title` hold the ENGLISH name
 * ("Manual Therapies", "Therapeutic Facials"), whoever booked and in whatever
 * language: it is what the booking form, the desk and the edit screen write,
 * and nothing is migrated. So a reader never prints the stored text: every
 * email, notice, page and dashboard screen asks `serviceNameIn(locale, { id,
 * title })` and gets the name in its own language.
 *
 * The id decides when it is a known one (`bookings.service_id`,
 * `service_settings.id`). Without it, the stored title is looked up among every
 * name a service has been written with (both languages, the titles of
 * `service_settings` and of `bookableServices`, the capitalised forms of the
 * public copy), with no regard to case, accents, spaces or punctuation. A title
 * nobody declares (one somebody typed by hand) is printed as it is.
 *
 * Pure and browser-safe: no server import, nothing read.
 */

export type ServiceLocale = "es" | "en";

/**
 * Each service's name in both languages. Equal, key for key, to `services` of
 * `messages/{es,en}/dashboard.json` (a test pins them together).
 */
export const SERVICE_NAMES: Readonly<
  Record<string, Readonly<{ es: string; en: string }>>
> = {
  "manual-therapies": { es: "Terapias manuales", en: "Manual Therapies" },
  "facial-therapies": {
    es: "Faciales terapéuticos",
    en: "Therapeutic Facials",
  },
  "contrast-therapy": { es: "Terapia de contraste", en: "Contrast Therapy" },
  "breathing-sessions": {
    es: "Sesiones de respiración",
    en: "Breathing Sessions",
  },
  "red-light-therapy": { es: "Terapia de luz roja", en: "Red Light Therapy" },
  "hyperbaric-chambers": {
    es: "Cámaras hiperbáricas",
    en: "Hyperbaric Chambers",
  },
  "intravenous-therapy": { es: "Terapia IV", en: "IV Therapy" },
  "regenerative-medicine": {
    es: "Medicina regenerativa",
    en: "Regenerative Medicine",
  },
  "functional-well-being": {
    es: "Bienestar funcional",
    en: "Functional Well-being",
  },
};

/**
 * Other names a service has been stored or written with, beyond the two above
 * (which are names of it too). Only words that differ need a line: case,
 * accents, spaces and punctuation are ignored when comparing.
 */
const OTHER_NAMES: Readonly<Record<string, readonly string[]>> = {
  "contrast-therapy": ["Thermal Contrast", "Contraste térmico"],
  "hyperbaric-chambers": ["Hyperbaric Oxygen", "Oxígeno hiperbárico"],
  // `service_settings.title`, and the public copy's longer form.
  "intravenous-therapy": ["Intravenous Therapy", "Terapia intravenosa"],
};

/**
 * A name as two are compared: no accents, no case, nothing but letters and
 * digits ("Functional Well-being" and "functional wellbeing" are one).
 */
function comparable(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/** Every known name, as compared, and the service it is a name of. */
const ID_OF_NAME = new Map<string, string>();
for (const [id, names] of Object.entries(SERVICE_NAMES)) {
  for (const name of [names.es, names.en, ...(OTHER_NAMES[id] ?? [])]) {
    const key = comparable(name);
    if (key && !ID_OF_NAME.has(key)) ID_OF_NAME.set(key, id);
  }
}

/** The service a stored title names, or null when no service declares it. */
export function serviceIdOfTitle(
  title: string | null | undefined,
): string | null {
  if (typeof title !== "string") return null;
  return ID_OF_NAME.get(comparable(title)) ?? null;
}

/** The reader's language as this module reads it: `es` is Spanish, anything else English. */
export function serviceLocaleOf(value: unknown): ServiceLocale {
  return value === "es" ? "es" : "en";
}

/**
 * The service's name in `locale`: by its id when it is a known one, else by
 * its stored title when that is a known name, else the stored title as it is,
 * else the id, else "".
 */
export function serviceNameIn(
  locale: ServiceLocale,
  service: { id?: string | null; title?: string | null },
): string {
  const lang = serviceLocaleOf(locale);
  const id = typeof service.id === "string" ? service.id.trim() : "";
  if (id && Object.hasOwn(SERVICE_NAMES, id)) return SERVICE_NAMES[id]![lang];
  const title = typeof service.title === "string" ? service.title : "";
  const titleId = serviceIdOfTitle(title);
  if (titleId) return SERVICE_NAMES[titleId]![lang];
  return title.trim() ? title : id;
}
