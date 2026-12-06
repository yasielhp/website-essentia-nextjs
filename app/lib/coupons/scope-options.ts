import { serviceNameIn, type ServiceLocale } from "@/lib/services/service-name";
import { eurosToCents } from "./rules";

/**
 * What the form offers a coupon to apply to: the services and, inside each,
 * its session types (the "treatments" the team talks about). Plain values and
 * pure functions, so the reading (`app/services/coupon-scope.client.ts`) and
 * the screen can be tested apart.
 *
 * Prices are in CENTS, like everything the coupon rules touch. A session type
 * costs what the website charges, else the centre's price (the booking form's
 * own rule, `priceOf` in `bookings/public-booking.ts`, and what `save.ts`
 * checks a fixed amount against), and a type with neither has no price.
 */

export type ScopeTier = {
  id: string;
  label: string;
  /** Length of the session, when the row says it. */
  minutes: number | null;
  /** Switched off in Settings: not on sale, but a coupon may still name it. */
  active: boolean;
  /** What the website charges, in cents; null when it has no price. */
  listCents: number | null;
};

export type ScopeService = {
  id: string;
  title: string;
  tiers: ScopeTier[];
};

/** A service as `service_settings` holds it (only what the form reads). */
export type ServiceRow = {
  id: string;
  title: string | null;
  active: boolean | null;
};

/** A session type as `service_tiers` holds it (only what the form reads). */
export type TierRow = {
  id: string;
  service_id: string | null;
  label: string | null;
  duration_minutes: number | null;
  price_eur: unknown;
  price_center_eur: unknown;
  active: boolean | null;
  sort_order: number | null;
};

/** A service's title as the form shows it: in `locale` when one is given, else as stored. */
function titleIn(
  locale: ServiceLocale | undefined,
  service: ServiceRow,
): string {
  const stored = service.title?.trim() || "";
  if (!locale) return stored || service.id;
  return serviceNameIn(locale, { id: service.id, title: stored }) || service.id;
}

/** `numeric` columns may arrive as text; anything that is not a price is null. */
export function listCentsOf(
  priceEur: unknown,
  priceCenterEur: unknown,
): number | null {
  const raw = priceEur ?? priceCenterEur;
  const euros =
    typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
  if (typeof euros !== "number") return null;
  const cents = eurosToCents(euros);
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

/**
 * The services that are on sale and have at least one session type, each with
 * its session types in the order Settings keeps them. A service with no
 * session type has nothing a coupon could take anything off, so it is not
 * offered; one that is already on a coupon is still shown by the form (as one
 * that is no longer offered), never silently dropped.
 */
export function buildScopeOptions(
  services: ServiceRow[],
  tiers: TierRow[],
  /**
   * The reader's language: `service_settings.title` is stored in English, so
   * with a locale each service is named in it (`serviceNameIn`). Without one,
   * the stored title.
   */
  locale?: ServiceLocale,
): ScopeService[] {
  const byService = new Map<string, TierRow[]>();
  for (const tier of tiers) {
    if (!tier.service_id) continue;
    const list = byService.get(tier.service_id) ?? [];
    list.push(tier);
    byService.set(tier.service_id, list);
  }

  const out: ScopeService[] = [];
  for (const service of services) {
    if (service.active !== true) continue;
    const rows = byService.get(service.id);
    if (!rows || rows.length === 0) continue;
    const ordered = [...rows].sort(
      (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0),
    );
    out.push({
      id: service.id,
      title: titleIn(locale, service),
      tiers: ordered.map((row) => ({
        id: row.id.toLowerCase(),
        label: row.label?.trim() || row.id,
        minutes:
          typeof row.duration_minutes === "number"
            ? row.duration_minutes
            : null,
        active: row.active === true,
        listCents: listCentsOf(row.price_eur, row.price_center_eur),
      })),
    });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title));
}

/**
 * The name of EVERY session type read, offered or not, by id: a coupon may name
 * one of a service that is off sale, which `buildScopeOptions` leaves out, and
 * the form can still say which it is.
 */
export function tierLabelsOf(tiers: TierRow[]): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const tier of tiers) {
    const label = tier.label?.trim();
    if (label) labels[tier.id.toLowerCase()] = label;
  }
  return labels;
}

/**
 * The title of EVERY service read, on sale or not, by id: a coupon may name a
 * service that is off sale (which `buildScopeOptions` leaves out), and the
 * form can still say which it is by its title.
 */
export function serviceTitlesOf(
  services: ServiceRow[],
  /** As in `buildScopeOptions`: the language each title is given in. */
  locale?: ServiceLocale,
): Record<string, string> {
  const titles: Record<string, string> = {};
  for (const service of services) {
    if (!service.title?.trim()) continue;
    titles[service.id] = titleIn(locale, service);
  }
  return titles;
}

/** Every session type of every service, by id. */
export function tiersById(services: ScopeService[]): Map<string, ScopeTier> {
  const map = new Map<string, ScopeTier>();
  for (const service of services) {
    for (const tier of service.tiers) map.set(tier.id, tier);
  }
  return map;
}

/** The ids on a coupon that the offered services and session types do not hold. */
export function unknownScope(
  services: ScopeService[],
  serviceIds: string[],
  tierIds: string[],
): { serviceIds: string[]; tierIds: string[] } {
  const knownServices = new Set(services.map((s) => s.id));
  const knownTiers = tiersById(services);
  return {
    serviceIds: serviceIds.filter((id) => !knownServices.has(id)),
    tierIds: tierIds.filter((id) => !knownTiers.has(id)),
  };
}
