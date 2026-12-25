import { formatMediumDate, formatPrice } from "@/utils/format";
import {
  canaryDayStart,
  discountFromText,
  type CouponFormState,
} from "./form-state";
import { couponDiscountCents } from "./rules";
import { tiersById, type ScopeService } from "./scope-options";

/**
 * What the form says back about the coupon being written: the figures and the
 * names its lines are made of, and the warning about treatments it would never
 * apply to. Pure.
 *
 * Nothing here judges the coupon: the server does that on save, and the judge
 * (`validate.ts`) on every use. This only describes what the form holds.
 */

export type Format = {
  /** Cents as money in the reader's language. */
  money: (cents: number) => string;
  /** A Canary day (`YYYY-MM-DD`) as a short date. */
  day: (day: string) => string;
  /** A list of names as a sentence ("A, B and C"). */
  list: (items: string[]) => string;
};

/** The figures in the language of the screen, in Canary time. */
export function makeFormat(locale: "es" | "en"): Format {
  const list = new Intl.ListFormat(locale === "es" ? "es-ES" : "en-GB", {
    style: "long",
    type: "conjunction",
  });
  return {
    money: (cents) => formatPrice(cents / 100, locale),
    day: (day) => formatMediumDate(canaryDayStart(day), locale),
    list: (items) => list.format(items),
  };
}

/** Names a line may print, by id; an id that is not here is said by count. */
export type SummaryNames = {
  services: Record<string, string>;
  tiers: Record<string, string>;
  segments: Record<string, string>;
};

/**
 * How many of the treatments the form covers could never take this discount
 * off: it would leave less than the bank's minimum (`MIN_CHARGE_CENTS`, so a
 * fixed amount near the price, or a percent of a cheap session). The counts
 * are of ACTIVE session types with a price, the ones the server's own check
 * (`discount_never_applies`) looks at; one with no price is not counted.
 * Null while there is nothing to say: no usable discount, no options read yet,
 * or nothing covered has a price.
 */
export function neverApplies(
  state: CouponFormState,
  services: ScopeService[] | null,
): { covered: number; blocked: number } | null {
  const type = state.discountType;
  if (services === null || type === "" || state.scope === "") return null;
  const discount = discountFromText(type, state.discountValue);
  if ("error" in discount) return null;

  const byId = tiersById(services);
  const covered = new Map<string, number>();
  const take = (id: string) => {
    const tier = byId.get(id);
    if (tier && tier.active && tier.listCents !== null) {
      covered.set(id, tier.listCents);
    }
  };

  if (state.scope === "all") {
    for (const id of byId.keys()) take(id);
  } else {
    for (const service of services) {
      if (state.serviceIds.includes(service.id)) {
        for (const tier of service.tiers) take(tier.id);
      }
    }
    for (const id of state.tierIds) take(id);
  }
  if (covered.size === 0) return null;

  let blocked = 0;
  for (const listCents of covered.values()) {
    const off = couponDiscountCents(
      { discount_type: type, discount_value: discount.value },
      listCents,
    );
    if (off === null) blocked += 1;
  }
  return { covered: covered.size, blocked };
}
