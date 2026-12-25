"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { MultiOptionSelect } from "@/components/ui/multi-option-select";
import { OptionSelect } from "@/components/ui/option-select";
import type { ScopeChoice } from "@/lib/coupons/form-state";
import type { ValidationKey } from "@/lib/coupons/form-state";
import { unknownScope } from "@/lib/coupons/scope-options";
import {
  changedIds,
  scopeValues,
  serviceOptions,
  tierOptions,
  type ScopeWords,
} from "@/lib/coupons/select-options";
import { ErrorLine } from "./field";
import type { ScopeLoad } from "./use-coupon-data";

/**
 * "Applies to": everything, or only some services and treatments. The choice
 * is a select (one of two, each with its explanation), labelled in view and
 * bound to it, and `onScope(choice)` is its change, as it was with the radios.
 *
 * "Only some" is two selects, not a tree of boxes: whole SERVICES (one option
 * each, which takes all its session types, now and later) and single
 * TREATMENTS (one option each). A treatment of a service picked as a whole is
 * included: it stays in the list, greyed and marked, cannot be toggled on its
 * own and is not part of the select's value (the rules are
 * `app/lib/coupons/select-options.ts`, which also turns what a select hands
 * back into the toggles the form already has: its state and reducers are the
 * same as with boxes). Both lists empty is "everything", so choosing "only
 * some" and picking nothing is refused by the form, not sent.
 *
 * What the coupon already names but the read does not offer (a service that is
 * off sale, a session type that is gone) is listed apart so it can be seen and
 * taken off, and is never dropped without a word: a service by its name (its
 * id), a session type by its label when the read knows it and else as "a
 * session type that was withdrawn", never by a piece of its id. That box is
 * only about a coupon that is limited to some services, and only when the
 * list WAS read: while the read failed nothing is called unknown (the picker
 * says the list could not be loaded and that what the coupon holds is kept).
 */
export function ScopePicker({
  scope,
  serviceIds,
  tierIds,
  load,
  error,
  disabled,
  onScope,
  onToggleService,
  onToggleTier,
  onRemoveUnknown,
  onRetry,
}: {
  /** Empty while she has not chosen. */
  scope: ScopeChoice | "";
  serviceIds: string[];
  tierIds: string[];
  load: ScopeLoad;
  error?: ValidationKey;
  disabled: boolean;
  onScope: (choice: ScopeChoice | "") => void;
  onToggleService: (id: string) => void;
  onToggleTier: (id: string) => void;
  onRemoveUnknown: (kind: "service" | "tier", id: string) => void;
  onRetry: () => void;
}) {
  const t = useTranslations("dashboard.coupons.scope");
  const tCommon = useTranslations("dashboard.common");
  const services = load.status === "ready" ? load.services : [];
  const unknown = unknownScope(services, serviceIds, tierIds);
  const hasUnknown =
    scope === "some" &&
    load.status === "ready" &&
    unknown.serviceIds.length + unknown.tierIds.length > 0;
  const tierLabels = load.status === "ready" ? load.tierLabels : {};
  const serviceTitles = load.status === "ready" ? load.serviceTitles : {};
  const held = serviceIds.length + tierIds.length;

  // What the two selects are made of, from the same words as the rest.
  const words: ScopeWords = {
    serviceDesc: t("serviceDesc"),
    tierOff: t("tierOff"),
    included: t("included"),
    minutes: (count) => t("minutes", { count }),
  };
  const values = scopeValues(services, serviceIds, tierIds);
  const filterWords = {
    searchLabel: t("searchLabel"),
    searchPlaceholder: t("searchPlaceholder"),
    emptyText: t("noMatches"),
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <label
          htmlFor="coupon-scope"
          className="text-petroleum-500 text-xs font-medium"
        >
          {t("label")}
        </label>
        <OptionSelect<ScopeChoice | "">
          id="coupon-scope"
          value={scope}
          placeholder={tCommon("selectOption")}
          options={(["all", "some"] as const).map((choice) => ({
            value: choice,
            label: t(`choice.${choice}`),
            desc: t(`choiceHelp.${choice}`),
          }))}
          onChange={onScope}
          disabled={disabled}
          // The choice shows or hides what is below it: arrows move through the
          // list, and a choice is made by activating an option.
          commitOnArrows={false}
          // Below unless there is no room there, and then above.
          placement="auto"
          {...filterWords}
          ariaDescribedBy={error ? "coupon-scope-error" : undefined}
          invalid={Boolean(error)}
        />
      </div>

      {scope === "some" && load.status === "loading" && (
        <div
          role="status"
          aria-label={t("loading")}
          className="bg-sand-100 h-32 animate-pulse rounded-xl"
        />
      )}

      {scope === "some" && load.status === "failed" && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-yellow-50 px-4 py-3">
          <p role="alert" className="text-sm text-yellow-800">
            {held > 0 ? t("loadFailedHeld") : t("loadFailed")}
          </p>
          <Button variant="outline" size="sm" onClick={onRetry}>
            {t("retry")}
          </Button>
        </div>
      )}

      {scope === "some" && load.status === "ready" && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="coupon-scope-services"
              className="text-petroleum-500 text-xs font-medium"
            >
              {t("servicesLabel")}
            </label>
            <MultiOptionSelect
              id="coupon-scope-services"
              value={values.services}
              options={serviceOptions(load.services, words)}
              placeholder={t("servicesPlaceholder")}
              placement="auto"
              disabled={disabled}
              onChange={(next) => {
                // One change per click: the form toggles that one service.
                for (const id of changedIds(values.services, next)) {
                  onToggleService(id);
                }
              }}
              {...filterWords}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="coupon-scope-tiers"
              className="text-petroleum-500 text-xs font-medium"
            >
              {t("tiersLabel")}
            </label>
            <MultiOptionSelect
              id="coupon-scope-tiers"
              value={values.tiers}
              options={tierOptions(load.services, serviceIds, words)}
              placeholder={t("tiersPlaceholder")}
              placement="auto"
              disabled={disabled}
              onChange={(next) => {
                for (const id of changedIds(values.tiers, next)) {
                  onToggleTier(id);
                }
              }}
              {...filterWords}
            />
            <p className="text-petroleum-400 text-xs">{t("tiersHelp")}</p>
          </div>
        </div>
      )}

      {hasUnknown && (
        <div className="flex flex-col gap-2 rounded-xl bg-yellow-50 px-4 py-3">
          <p className="text-sm font-medium text-yellow-800">
            {t("unknownTitle")}
          </p>
          <p className="text-xs text-yellow-800">{t("unknownHelp")}</p>
          <ul className="flex flex-wrap gap-2">
            {unknown.serviceIds.map((id) => {
              // Its title when the read knows it, else "withdrawn": never its id.
              const title = serviceTitles[id];
              return (
                <li key={`s-${id}`}>
                  <UnknownChip
                    label={
                      title
                        ? t("unknownService", { name: title })
                        : t("unknownServiceGone")
                    }
                    removeLabel={t("removeUnknown", {
                      name: title ?? t("unknownServiceGone"),
                    })}
                    disabled={disabled}
                    onRemove={() => onRemoveUnknown("service", id)}
                  />
                </li>
              );
            })}
            {unknown.tierIds.map((id) => {
              const label = tierLabels[id];
              return (
                <li key={`t-${id}`}>
                  <UnknownChip
                    label={
                      label ? t("unknownTier", { label }) : t("unknownTierGone")
                    }
                    removeLabel={t("removeUnknown", {
                      name: label ?? t("unknownTierGone"),
                    })}
                    disabled={disabled}
                    onRemove={() => onRemoveUnknown("tier", id)}
                  />
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {error && <ErrorLine id="coupon-scope-error" code={error} />}
    </div>
  );
}

function UnknownChip({
  label,
  removeLabel,
  disabled,
  onRemove,
}: {
  label: string;
  removeLabel: string;
  disabled: boolean;
  onRemove: () => void;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs text-yellow-900">
      {label}
      <button
        type="button"
        onClick={onRemove}
        disabled={disabled}
        aria-label={removeLabel}
        className="min-h-6 min-w-6 rounded-full font-medium underline disabled:opacity-50"
      >
        ×
      </button>
    </span>
  );
}
