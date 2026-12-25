"use client";

import { useEffect, useState, type Dispatch } from "react";
import { useTranslations } from "next-intl";
import { INPUT_CLASS } from "@/constants/form-styles";
import { Button } from "@/components/ui/button";
import { insforge } from "@/lib/insforge";
import { OptionSelect, type SelectOption } from "@/components/ui/option-select";
import type { TriggerEvent } from "@/types/campaign";
import { AppointmentWhen } from "./appointment-when";
import type { FormAction, FormState } from "./form-state";

/** The kinds whose trigger the admin chooses; the others have one event only. */
const CHOICES: Partial<Record<FormState["kind"], TriggerEvent[]>> = {
  automated: ["segment_entry", "after_booking", "first_visit"],
  dateBased: ["birthday", "first_booking_anniversary"],
  // Before or after each appointment; the step draws its own controls for it.
  appointment: ["before_visit", "after_visit"],
};

export function hasTriggerStep(kind: FormState["kind"]): boolean {
  return kind in CHOICES;
}

/**
 * When an automated campaign fires. Only shown for the kinds that offer a
 * choice; an autoresponder or a blog announcement has exactly one event and
 * the review step just says so.
 */
export function TriggerStep(props: {
  state: FormState;
  dispatch: Dispatch<FormAction>;
  onDone: () => void;
}) {
  // An appointment notice is timed in hours around each booking: its own step.
  return props.state.kind === "appointment" ? (
    <AppointmentWhen {...props} />
  ) : (
    <EventTriggerStep {...props} />
  );
}

function EventTriggerStep({
  state,
  dispatch,
  onDone,
}: {
  state: FormState;
  dispatch: Dispatch<FormAction>;
  onDone: () => void;
}) {
  const t = useTranslations("dashboard.campaigns.trigger");
  const fieldError = useTranslations("dashboard.validation");
  const tCommon = useTranslations("dashboard.common");
  const { kind, trigger, submitting, fieldErrors } = state;
  // The event the kind starts from is not shown as if it had been picked.
  const picked = state.chosen.trigger ? trigger.event : undefined;
  const events = CHOICES[kind] ?? [];
  const options: SelectOption<TriggerEvent | "">[] = events.map((event) => ({
    value: event,
    label: t(`event.${event}`),
    // "Now and as they come in" is a filter's; a hand-made list does not grow.
    desc:
      event === "segment_entry" && state.audience.manualOnly
        ? t("eventDescList.segment_entry")
        : t(`eventDesc.${event}`),
  }));
  const daysError = fieldErrors["trigger.days"];

  // The session types a first-visit campaign can be limited to.
  const [tiers, setTiers] = useState<{ id: string; label: string }[]>([]);
  useEffect(() => {
    let cancelled = false;
    void insforge.database
      .from("service_tiers")
      .select("id, label")
      .eq("active", true)
      .order("label")
      .then(({ data }) => {
        if (cancelled) return;
        setTiers(
          ((data ?? []) as { id: string; label: string | null }[]).map(
            (row) => ({ id: row.id, label: row.label ?? row.id }),
          ),
        );
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const tierOptions: SelectOption<string>[] = [
    { value: "", label: t("tierAny") },
    ...tiers.map((tier) => ({ value: tier.id, label: tier.label })),
  ];
  const hoursError = fieldErrors["trigger.hours"];

  return (
    <section className="border-sand-200 animate-fade-in-up rounded-2xl border bg-white p-6">
      <h2 className="text-petroleum-500 mb-1 text-sm font-semibold">
        {t("title")}
      </h2>
      <p className="text-petroleum-400 mb-4 text-xs">{t("hint")}</p>

      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="campaign-trigger-event"
            className="text-petroleum-500 text-xs font-medium"
          >
            {t("when")}
          </label>
          <OptionSelect
            id="campaign-trigger-event"
            value={picked ?? ""}
            options={options}
            placeholder={tCommon("selectOption")}
            disabled={submitting}
            onChange={(event) =>
              event !== "" &&
              dispatch({
                type: "SET_TRIGGER",
                trigger: {
                  event,
                  ...(event === "after_booking"
                    ? { days: trigger.days ?? 3 }
                    : {}),
                  ...(event === "first_visit"
                    ? { hours: trigger.hours ?? 0 }
                    : {}),
                },
              })
            }
          />
        </div>

        {picked === "after_booking" && (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="campaign-trigger-days"
              className="text-petroleum-500 text-xs font-medium"
            >
              {t("days")}
            </label>
            <div className="flex items-center gap-2">
              <input
                id="campaign-trigger-days"
                type="number"
                min={0}
                max={365}
                value={trigger.days ?? ""}
                disabled={submitting}
                onChange={(e) => {
                  const days = Number(e.target.value);
                  dispatch({
                    type: "SET_TRIGGER",
                    trigger: {
                      ...trigger,
                      days: Number.isFinite(days) ? days : 0,
                    },
                  });
                }}
                className={`${INPUT_CLASS} w-28`}
              />
              <span className="text-petroleum-400 text-sm">
                {t("daysAfter")}
              </span>
            </div>
            {daysError && (
              <p className="text-xs text-red-500">
                {fieldError.has(daysError) ? fieldError(daysError) : daysError}
              </p>
            )}
          </div>
        )}

        {picked === "first_visit" && (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="campaign-trigger-tier"
              className="text-petroleum-500 text-xs font-medium"
            >
              {t("tier")}
            </label>
            <OptionSelect
              id="campaign-trigger-tier"
              value={trigger.tierId ?? ""}
              options={tierOptions}
              disabled={submitting}
              searchableFrom={12}
              onChange={(tierId) => {
                // "Any" is the absence of the key, not an empty string.
                const next = { ...trigger };
                delete next.tierId;
                dispatch({
                  type: "SET_TRIGGER",
                  trigger: tierId ? { ...next, tierId } : next,
                });
              }}
            />
            <p className="text-petroleum-400 text-xs">{t("tierHint")}</p>
          </div>
        )}

        {picked === "first_visit" && (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="campaign-trigger-hours"
              className="text-petroleum-500 text-xs font-medium"
            >
              {t("hours")}
            </label>
            <div className="flex items-center gap-2">
              <input
                id="campaign-trigger-hours"
                type="number"
                min={0}
                max={168}
                value={trigger.hours ?? ""}
                disabled={submitting}
                onChange={(e) => {
                  const hours = Number(e.target.value);
                  dispatch({
                    type: "SET_TRIGGER",
                    trigger: {
                      ...trigger,
                      hours: Number.isFinite(hours) ? hours : 0,
                    },
                  });
                }}
                className={`${INPUT_CLASS} w-28`}
              />
              <span className="text-petroleum-400 text-sm">
                {t("hoursAfter")}
              </span>
            </div>
            {hoursError && (
              <p className="text-xs text-red-500">
                {fieldError.has(hoursError)
                  ? fieldError(hoursError)
                  : hoursError}
              </p>
            )}
          </div>
        )}

        <div className="flex justify-end">
          <Button size="md" disabled={submitting || !picked} onClick={onDone}>
            {t("confirm")}
          </Button>
        </div>
      </div>
    </section>
  );
}
