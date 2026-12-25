import type { useTranslations } from "next-intl";
import {
  discountFromText,
  isRealDay,
  type CouponFormState,
} from "@/lib/coupons/form-state";
import type { Format, SummaryNames } from "@/lib/coupons/form-summary";
import type { StepId } from "@/lib/coupons/form-steps";

type T = ReturnType<typeof useTranslations<"dashboard.coupons">>;

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** What each step says once it is folded, in one line, in the list's own words. */
export function stepValues(
  state: CouponFormState,
  names: SummaryNames,
  t: T,
  format: Format,
): Record<StepId, string> {
  const discount =
    state.discountType === ""
      ? null
      : discountFromText(state.discountType, state.discountValue);
  const figure = !discount || "error" in discount ? null : discount.value;

  const picked = [
    ...state.serviceIds.map((id) => names.services[id]),
    ...state.tierIds.map((id) => names.tiers[id]),
  ];
  const counted = [
    state.serviceIds.length > 0 &&
      t("list.scopeServices", { count: state.serviceIds.length }),
    state.tierIds.length > 0 &&
      t("list.scopeTiers", { count: state.tierIds.length }),
  ].filter(Boolean);

  const total = Number(state.maxRedemptions);
  const perClient = Number(state.maxPerClient);
  const from = isRealDay(state.startsOn) ? format.day(state.startsOn) : null;
  const to = isRealDay(state.endsOn) ? format.day(state.endsOn) : null;

  const who = () => {
    switch (state.who) {
      case "":
        return "";
      case "conditions":
        return [
          state.newClients && t("whoPicker.newClients"),
          state.newsletterOnly && t("whoPicker.newsletter"),
        ]
          .filter(Boolean)
          .join(" · ");
      case "segment": {
        const name = names.segments[state.segmentId];
        return name ? t("list.whoSegment", { name }) : t("eligibility.segment");
      }
      default:
        return t(`eligibility.${state.who}`);
    }
  };

  return {
    identity: `${state.code} · ${state.name.trim()}`,
    discount:
      figure === null
        ? ""
        : state.discountType === "percent"
          ? t("list.percent", { value: figure })
          : format.money(figure),
    scope:
      state.scope === "all"
        ? t("list.scopeEverything")
        : // An id nobody can name is counted, never printed.
          picked.every(Boolean)
          ? picked.join(", ")
          : counted.join(" · "),
    limits: [
      total >= 1
        ? capital(t("summary.totalUses", { count: total }))
        : t("limits.noLimit"),
      capital(
        perClient > 1
          ? t("summary.timesPerClient", { count: perClient })
          : t("summary.oncePerClient"),
      ),
      from && to
        ? t("list.validBetween", { from, to })
        : from
          ? t("list.validFrom", { from })
          : to
            ? t("list.validUntil", { to })
            : t("list.validNone"),
    ].join(" · "),
    who: who(),
  };
}
