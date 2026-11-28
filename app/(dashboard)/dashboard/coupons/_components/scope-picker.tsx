"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import type { ScopeChoice } from "@/lib/coupons/form-state";
import type { ValidationKey } from "@/lib/coupons/form-state";
import { unknownScope } from "@/lib/coupons/scope-options";
import { ErrorLine } from "./field";
import type { ScopeLoad } from "./use-coupon-data";

const RADIO = "accent-petroleum-700 size-4";

/**
 * "Applies to": everything, or only some services and treatments.
 *
 * A service ticked covers every session type it has, now and later; a session
 * type of a ticked service is shown ticked and cannot be unticked on its own
 * (it is included). A session type can also be ticked by itself without its
 * service. Both lists empty is "everything", so choosing "only some" and
 * ticking nothing is refused by the form, not sent.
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
  scope: ScopeChoice;
  serviceIds: string[];
  tierIds: string[];
  load: ScopeLoad;
  error?: ValidationKey;
  disabled: boolean;
  onScope: (choice: ScopeChoice) => void;
  onToggleService: (id: string) => void;
  onToggleTier: (id: string) => void;
  onRemoveUnknown: (kind: "service" | "tier", id: string) => void;
  onRetry: () => void;
}) {
  const t = useTranslations("dashboard.coupons.scope");
  const services = load.status === "ready" ? load.services : [];
  const unknown = unknownScope(services, serviceIds, tierIds);
  const hasUnknown =
    scope === "some" &&
    load.status === "ready" &&
    unknown.serviceIds.length + unknown.tierIds.length > 0;
  const tierLabels = load.status === "ready" ? load.tierLabels : {};
  const held = serviceIds.length + tierIds.length;

  return (
    <fieldset
      className="flex flex-col gap-3"
      aria-describedby={error ? "coupon-scope-error" : undefined}
    >
      <legend className="sr-only">{t("legend")}</legend>

      {(["all", "some"] as const).map((choice) => (
        <label key={choice} className="flex cursor-pointer items-start gap-2.5">
          <input
            type="radio"
            name="coupon-scope"
            value={choice}
            checked={scope === choice}
            disabled={disabled}
            onChange={() => onScope(choice)}
            className={`${RADIO} mt-0.5`}
          />
          <span className="flex flex-col">
            <span className="text-petroleum-700 text-sm font-medium">
              {t(`choice.${choice}`)}
            </span>
            <span className="text-petroleum-400 text-xs">
              {t(`choiceHelp.${choice}`)}
            </span>
          </span>
        </label>
      ))}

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
        <div className="border-sand-200 flex max-h-96 flex-col gap-4 overflow-y-auto rounded-xl border p-4">
          {load.services.map((service) => {
            const whole = serviceIds.includes(service.id);
            return (
              <div key={service.id} className="flex flex-col gap-2">
                <label className="flex cursor-pointer items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={whole}
                    disabled={disabled}
                    onChange={() => onToggleService(service.id)}
                    className={RADIO}
                  />
                  <span className="text-petroleum-700 text-sm font-medium">
                    {service.title}
                  </span>
                  <span className="text-petroleum-400 text-xs">
                    {t("wholeService")}
                  </span>
                </label>
                <ul className="ml-6 flex flex-col gap-1.5">
                  {service.tiers.map((tier) => {
                    const picked = tierIds.includes(tier.id);
                    return (
                      <li key={tier.id}>
                        <label
                          className={`flex items-center gap-2.5 ${
                            whole ? "opacity-70" : "cursor-pointer"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={whole || picked}
                            disabled={disabled || whole}
                            onChange={() => onToggleTier(tier.id)}
                            className={RADIO}
                          />
                          <span className="text-petroleum-700 text-sm">
                            {tier.label}
                            {tier.minutes !== null && (
                              <span className="text-petroleum-400">
                                {" · "}
                                {t("minutes", { count: tier.minutes })}
                              </span>
                            )}
                          </span>
                          {!tier.active && (
                            <span className="bg-sand-100 text-petroleum-500 rounded-full px-2 py-0.5 text-[11px] font-medium">
                              {t("tierOff")}
                            </span>
                          )}
                          {whole && (
                            <span className="text-petroleum-400 text-xs">
                              {t("included")}
                            </span>
                          )}
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      )}

      {hasUnknown && (
        <div className="flex flex-col gap-2 rounded-xl bg-yellow-50 px-4 py-3">
          <p className="text-sm font-medium text-yellow-800">
            {t("unknownTitle")}
          </p>
          <p className="text-xs text-yellow-800">{t("unknownHelp")}</p>
          <ul className="flex flex-wrap gap-2">
            {unknown.serviceIds.map((id) => (
              <li key={`s-${id}`}>
                <UnknownChip
                  label={t("unknownService", { id })}
                  removeLabel={t("removeUnknown", { name: id })}
                  disabled={disabled}
                  onRemove={() => onRemoveUnknown("service", id)}
                />
              </li>
            ))}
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
    </fieldset>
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
