"use client";

import { insforge } from "@/lib/insforge";
import type { ServiceLocale } from "@/lib/services/service-name";
import {
  buildScopeOptions,
  serviceTitlesOf,
  tierLabelsOf,
  type ScopeService,
  type ServiceRow,
  type TierRow,
} from "@/lib/coupons/scope-options";

/**
 * What the coupon form offers to apply a coupon to: the services that are on
 * sale and the session types of each, read with the team's own session (the
 * dashboard reads all the rows of both tables; RLS lets everybody read the
 * active ones and the team all of them, and nothing writes from here).
 *
 * A read that fails is a FAILURE, not an empty list: an empty one would read
 * as "there is nothing to pick" and, worse, would let the form show a coupon's
 * saved services as unknown. The caller says it and offers to try again.
 */
export async function fetchCouponScope(
  /** The dashboard's language: each service is named in it (`serviceNameIn`). */
  locale: ServiceLocale,
): Promise<
  | {
      ok: true;
      services: ScopeService[];
      tierLabels: Record<string, string>;
      serviceTitles: Record<string, string>;
    }
  | { ok: false }
> {
  try {
    const [services, tiers] = await Promise.all([
      // All of them, on sale or not: the ones off sale are not offered, but a
      // coupon may still name one and the form says its title.
      insforge.database.from("service_settings").select("id, title, active"),
      insforge.database
        .from("service_tiers")
        .select(
          "id, service_id, label, duration_minutes, price_eur, price_center_eur, active, sort_order",
        )
        .order("sort_order"),
    ]);
    if (services.error || tiers.error || !services.data || !tiers.data) {
      return { ok: false };
    }
    return {
      ok: true,
      services: buildScopeOptions(
        services.data as ServiceRow[],
        tiers.data as TierRow[],
        locale,
      ),
      tierLabels: tierLabelsOf(tiers.data as TierRow[]),
      serviceTitles: serviceTitlesOf(services.data as ServiceRow[], locale),
    };
  } catch {
    return { ok: false };
  }
}
