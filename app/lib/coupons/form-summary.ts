import { formatMediumDate, formatPrice } from "@/utils/format";
import {
  canaryDayStart,
  discountFromText,
  isRealDay,
  type CouponFormState,
} from "./form-state";
import { couponDiscountCents } from "./rules";
import { tiersById, type ScopeService } from "./scope-options";

/**
 * What the form says back about the coupon being written: the one sentence of
 * the summary card ("10 % off Manual Therapies, once per client, until 31 Dec")
 * and the warning about treatments it would never apply to. Pure: the words
 * come in through `Say`, the figures through `Format`, so the very copy of
 * `messages/{es,en}/dashboard.json` can be held to the sentence in a test.
 *
 * Nothing here judges the coupon: the server does that on save, and the judge
 * (`validate.ts`) on every use. This only describes what the form holds.
 */

/** A translator for `dashboard.coupons.summary.*` (keys relative to it). */
export type Say = (
  key: string,
  values?: Record<string, string | number>,
) => string;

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

/** Names a summary may print, by id; an id that is not here is said by count. */
export type SummaryNames = {
  services: Record<string, string>;
  tiers: Record<string, string>;
  segments: Record<string, string>;
};

/** The most names printed in the sentence; past it the sentence counts them. */
const MAX_NAMES = 3;

/**
 * The sentence, or null while one of its choices is still unmade (it would
 * read as "nothing" or as "everyone") or the discount is not yet a usable
 * figure (a summary of "— off everything" would say nothing).
 */
export function summarize(
  state: CouponFormState,
  names: SummaryNames,
  say: Say,
  format: Format,
): string | null {
  if (state.discountType === "" || state.scope === "" || state.who === "") {
    return null;
  }
  const discount = discountFromText(state.discountType, state.discountValue);
  if ("error" in discount) return null;

  const parts: string[] = [
    state.discountType === "percent"
      ? say("percent", { value: discount.value })
      : say("fixed", { amount: format.money(discount.value) }),
  ];

  // Where it applies.
  if (state.scope === "all") {
    parts[0] += ` ${say("scopeAll")}`;
  } else {
    const picked = [
      ...state.serviceIds.map((id) => names.services[id]),
      ...state.tierIds.map((id) => names.tiers[id]),
    ];
    const count = state.serviceIds.length + state.tierIds.length;
    if (count === 0) {
      parts[0] += ` ${say("scopeNone")}`;
    } else if (count <= MAX_NAMES && picked.every((n) => Boolean(n))) {
      parts[0] += ` ${say("scopeNamed", { names: format.list(picked as string[]) })}`;
    } else {
      const pieces = [
        state.serviceIds.length > 0
          ? say("scopeServices", { count: state.serviceIds.length })
          : null,
        state.tierIds.length > 0
          ? say("scopeTiers", { count: state.tierIds.length })
          : null,
      ].filter((p): p is string => p !== null);
      parts[0] += ` ${say("scopeCounted", { what: format.list(pieces) })}`;
    }
  }

  // How often.
  const perClient = Number(state.maxPerClient);
  if (Number.isInteger(perClient) && perClient >= 1) {
    parts.push(
      perClient === 1
        ? say("oncePerClient")
        : say("timesPerClient", { count: perClient }),
    );
  }
  const total = Number(state.maxRedemptions);
  if (
    state.maxRedemptions.trim() !== "" &&
    Number.isInteger(total) &&
    total >= 1
  ) {
    parts.push(say("totalUses", { count: total }));
  }

  // Who.
  switch (state.who) {
    case "conditions":
      if (state.newClients && state.newsletterOnly) {
        parts.push(say("whoNewNewsletter"));
      } else if (state.newClients) parts.push(say("whoNew"));
      else if (state.newsletterOnly) parts.push(say("whoNewsletter"));
      break;
    case "segment":
      parts.push(
        names.segments[state.segmentId]
          ? say("whoSegmentNamed", { name: names.segments[state.segmentId]! })
          : say("whoSegment"),
      );
      break;
    case "custom":
      parts.push(say("whoCustom"));
      break;
    case "unreadable":
      parts.push(say("whoUnreadable"));
      break;
    default:
      break;
  }

  // When.
  const from = isRealDay(state.startsOn) ? state.startsOn : null;
  const to = isRealDay(state.endsOn) ? state.endsOn : null;
  if (from && to) {
    parts.push(say("between", { from: format.day(from), to: format.day(to) }));
  } else if (from) {
    parts.push(say("since", { from: format.day(from) }));
  } else if (to) {
    parts.push(say("until", { to: format.day(to) }));
  }

  return parts.join(", ");
}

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
