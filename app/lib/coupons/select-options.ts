import type { SelectOption } from "@/components/ui/option-select";
import type { ScopeService, ScopeTier } from "./scope-options";

/**
 * What the coupon form's two multiple selects are made of and how what they
 * hand back becomes the toggles the form already has. Pure: the words come in
 * through `ScopeWords`, so a test holds the very copy of the dashboard to the
 * options, and the form's state and reducers are untouched (they still hear
 * "this service was toggled", "this session type was toggled").
 *
 * THE RULE THIS KEEPS, from the tree of checkboxes it replaces: a session type
 * of a service that is picked as a whole is INCLUDED. It is shown, greyed, with
 * the word "included", it cannot be toggled on its own, and it is NOT part of
 * the select's value (it is covered, not chosen). A coupon that holds both (a
 * stored one may) keeps both: the redundant session type stays in the form's
 * list, it is only not shown as chosen.
 */

/** The words of the options, already in the language of the screen. */
export type ScopeWords = {
  /** A service's description: that it takes all its session types. */
  serviceDesc: string;
  /** "Switched off": the session type is not on sale. */
  tierOff: string;
  /** "Included": the service is picked as a whole. */
  included: string;
  /** "60 min". */
  minutes: (count: number) => string;
};

/** One option per service: its title, and what picking it means. */
export function serviceOptions(
  services: ScopeService[],
  words: Pick<ScopeWords, "serviceDesc">,
): SelectOption<string>[] {
  return services.map((service) => ({
    value: service.id,
    label: service.title,
    desc: words.serviceDesc,
  }));
}

/** "Service title · 60 min", or the title alone when the length is unknown. */
function tierDesc(
  service: ScopeService,
  tier: ScopeTier,
  words: Pick<ScopeWords, "minutes">,
): string {
  return tier.minutes === null
    ? service.title
    : `${service.title} · ${words.minutes(tier.minutes)}`;
}

/**
 * One option per session type, grouped by service in the order they come in.
 * One that belongs to a service picked as a whole is `disabled` with the badge
 * "included" (which wins over "switched off": being included is why it cannot
 * be touched); an inactive one that can be picked carries "switched off".
 */
export function tierOptions(
  services: ScopeService[],
  serviceIds: string[],
  words: ScopeWords,
): SelectOption<string>[] {
  const whole = new Set(serviceIds);
  return services.flatMap((service) =>
    service.tiers.map((tier): SelectOption<string> => {
      const included = whole.has(service.id);
      return {
        value: tier.id,
        label: tier.label,
        desc: tierDesc(service, tier, words),
        ...(included
          ? { disabled: true, badge: words.included }
          : tier.active
            ? {}
            : { badge: words.tierOff }),
      };
    }),
  );
}

/**
 * What each select shows as chosen. The services: the coupon's own that the
 * read offers (what it names and the read does not offer is the unknown box's,
 * not a select's). The session types: the ones it names that are offered and
 * are not covered by a service picked as a whole.
 */
export function scopeValues(
  services: ScopeService[],
  serviceIds: string[],
  tierIds: string[],
): { services: string[]; tiers: string[] } {
  const offered = new Set(services.map((s) => s.id));
  const whole = new Set(serviceIds);
  // Every offered session type, with whether a service picked as a whole covers it.
  const coveredTier = new Map<string, boolean>();
  for (const service of services) {
    for (const tier of service.tiers) {
      coveredTier.set(tier.id, whole.has(service.id));
    }
  }
  return {
    services: serviceIds.filter((id) => offered.has(id)),
    tiers: tierIds.filter((id) => coveredTier.get(id) === false),
  };
}

/**
 * The ids whose membership differs between what was chosen and what the select
 * hands back: added ones and removed ones, each once, in the order they appear.
 * A multiple select sends one change per click, so this is one id; it is a list
 * so a clear-all or a paste would still be said exactly. The caller toggles
 * each (`toggleId` semantics: toggling an id that is there takes it out, one
 * that is not puts it in), which is why only CHANGED ids are returned.
 */
export function changedIds(current: string[], next: string[]): string[] {
  const before = new Set(current);
  const after = new Set(next);
  return [
    ...next.filter((id, i) => !before.has(id) && next.indexOf(id) === i),
    ...current.filter((id, i) => !after.has(id) && current.indexOf(id) === i),
  ];
}

// ── Who: the conditions ─────────────────────────────────────────────────

export type ConditionKey = "new" | "newsletter";

/** What the conditions select shows as chosen. */
export function conditionValue(
  newClients: boolean,
  newsletterOnly: boolean,
): ConditionKey[] {
  return [
    ...(newClients ? (["new"] as const) : []),
    ...(newsletterOnly ? (["newsletter"] as const) : []),
  ];
}

/**
 * What the conditions select handed back, as the two booleans the form has:
 * only the ones that CHANGED are present, so the caller calls its two
 * callbacks only for those.
 */
export function conditionChanges(
  newClients: boolean,
  newsletterOnly: boolean,
  next: string[],
): { newClients?: boolean; newsletterOnly?: boolean } {
  const wantNew = next.includes("new");
  const wantNewsletter = next.includes("newsletter");
  return {
    ...(wantNew !== newClients ? { newClients: wantNew } : {}),
    ...(wantNewsletter !== newsletterOnly
      ? { newsletterOnly: wantNewsletter }
      : {}),
  };
}

// ── Who: the choices ────────────────────────────────────────────────────

/** What the "who can use it" select offers (never "unreadable": that is a state, not a choice). */
export type WhoOption = "everyone" | "conditions" | "segment" | "custom";

/**
 * The choices, in order. Everyone, conditions and a segment are always there;
 * "custom conditions" only while the coupon holds conditions the form cannot
 * build (`hasCustom`), or is in that state: it stays a choice after another one
 * is picked, so there is always a way back to what was stored.
 */
export function whoChoices(hasCustom: boolean, who: string): WhoOption[] {
  return [
    "everyone",
    "conditions",
    "segment",
    ...(hasCustom || who === "custom" ? (["custom"] as const) : []),
  ];
}

/**
 * Which select of "who can use it" an error of the `eligibility` field is
 * about, so that one is marked and not all three: nothing ticked under
 * "conditions" is the conditions select's; a missing or vanished segment is
 * the segment select's; anything else (conditions that cannot be read, a
 * service the conditions name) is the main choice's.
 */
export function eligibilityErrorTarget(
  error: string | undefined,
): "who" | "conditions" | "segment" | null {
  if (error === undefined) return null;
  if (error === "conditionsEmpty") return "conditions";
  if (error === "segmentRequired" || error === "unknownSegment")
    return "segment";
  return "who";
}
