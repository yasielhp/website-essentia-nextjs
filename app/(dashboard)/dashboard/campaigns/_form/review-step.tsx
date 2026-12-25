"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import type { ServiceLocale } from "@/lib/services/service-name";
import { serviceLabelIn } from "./service-options";
import {
  WHATSAPP_MESSAGES_PER_RUN,
  triggerEventKey,
} from "@/lib/campaigns/whatsapp-form";
import { isAutomatedKind, type CampaignAudience } from "@/types/campaign";
import { ConfirmDialog } from "../../settings/messages/email/confirm-dialog";
import { useAppointmentTrigger } from "../kind-line";
import type { FormState } from "./form-state";
import { ReachFailed } from "./reach-failed";
import type { AudienceCount } from "./use-audience-reach";

const META_PRICING_URL =
  "https://developers.facebook.com/docs/whatsapp/pricing";

/** The button that sends or switches on: the focus goes back to it. */
const GO_BUTTON = "campaign-go-button";

/** The conditions as sentences, so the admin reads what they built. */
export function describeAudience(
  audience: CampaignAudience,
  t: ReturnType<typeof useTranslations<"dashboard.campaigns.review">>,
  tAudience: ReturnType<typeof useTranslations<"dashboard.campaigns.audience">>,
  /**
   * An email campaign: it reaches newsletter subscribers only, whatever its
   * conditions (the resolver's rule), so that is said first, always. A
   * segment on its own belongs to no channel and says it only as a filter.
   * `locale` is the dashboard's: the services are named in it.
   */
  options: { subscribersOnly?: boolean; locale: ServiceLocale },
): string[] {
  const subscribers = options.subscribersOnly === true;
  const lines: string[] = subscribers ? [t("condNewsletter")] : [];
  // A hand-made list is its people; the conditions were only how they were found.
  if (audience.manualOnly) {
    return [
      t("condManualList", { count: audience.manualIds.length }),
      ...lines,
    ];
  }
  if (audience.language !== "any") {
    lines.push(
      t("condLanguage", {
        value:
          audience.language === "es"
            ? tAudience("languageEs")
            : tAudience("languageEn"),
      }),
    );
  }
  if (audience.newsletter === true && !subscribers) {
    lines.push(t("condNewsletter"));
  }
  if (audience.neverBooked) lines.push(t("condNeverBooked"));
  if (audience.hasBooked) lines.push(t("condHasBooked"));
  if (audience.services.length > 0) {
    const titles = audience.services.map((id) =>
      serviceLabelIn(options.locale, id),
    );
    lines.push(t("condServices", { value: titles.join(", ") }));
  }
  if (audience.lastBooking) {
    lines.push(
      t(
        audience.lastBooking.op === "gt"
          ? "condLastBookingGt"
          : "condLastBookingLt",
        { days: audience.lastBooking.days },
      ),
    );
  }
  if (audience.manualIds.length > 0) {
    lines.push(t("condManual", { count: audience.manualIds.length }));
  }
  return lines;
}

/**
 * The ways out of a finished campaign. Who gets it and what it says are not
 * said again: they are the folded steps above, and the drawn email (or the
 * template) is in the content step.
 *
 * At the foot of the card, a test to oneself on the left; on the right the
 * send itself, or for an automated kind its switch. Those two ask first, in
 * a modal dialog, the send with the number of people in the question. There is no time to set (the
 * owner's, 2026-12-25): a campaign that goes by a date is an automated kind.
 */
export function ReviewStep({
  state,
  audienceCount,
  onTest,
  onSendNow,
  onActivate,
}: {
  state: FormState;
  /** How the count is going: a campaign reopened here has none at first. */
  audienceCount: AudienceCount;
  /** Sends the admin the campaign as written, in each of its languages. */
  onTest: () => Promise<void>;
  onSendNow: () => Promise<void>;
  /** Automated kinds: switch the campaign on instead of sending it. */
  onActivate: () => Promise<void>;
}) {
  const t = useTranslations("dashboard.campaigns.review");
  const tTrigger = useTranslations("dashboard.campaigns.trigger");
  const tType = useTranslations("dashboard.campaigns.type");
  const appointmentTrigger = useAppointmentTrigger();
  const { reach, submitting, error, kind, trigger } = state;
  const whatsapp = state.channel === "whatsapp";
  const [busy, setBusy] = useState<"test" | "send" | "activate" | null>(null);
  const automated = isAutomatedKind(kind);
  // The send cannot be undone, and an activated campaign starts messaging
  // people on its own: both ask before they do it.
  const [asking, setAsking] = useState(false);

  const count = reach?.count ?? 0;
  const disabled = submitting || busy !== null;

  const run = async (
    kind: NonNullable<typeof busy>,
    action: () => Promise<void>,
  ) => {
    setBusy(kind);
    try {
      await action();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {error && (
        <p className="rounded-xl bg-red-100 px-4 py-3 text-sm text-red-600">
          {error}
        </p>
      )}

      {/* Who gets it is said once, in the segment's folded step above. Here
          only what stops the send: no count, or nobody. */}
      {audienceCount.failed && (
        <ReachFailed
          onRetry={audienceCount.retry}
          notReady={audienceCount.notReady}
        />
      )}

      {reach?.count === 0 && (
        <p className="rounded-xl bg-yellow-50 px-4 py-3 text-sm text-yellow-800">
          {kind === "appointment" ? t("emptyAppointment") : t("emptyAudience")}
        </p>
      )}

      <section className="border-sand-200 flex flex-col gap-4 rounded-2xl border bg-white p-6">
        {whatsapp && (
          <div className="bg-sand-50 text-petroleum-500 flex flex-col gap-1 rounded-xl px-4 py-3 text-xs">
            <p>
              {t("whatsappCost")}{" "}
              <a
                href={META_PRICING_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="text-petroleum-700 font-medium underline underline-offset-2"
              >
                {t("whatsappCostLink")}
              </a>
            </p>
            <p>
              {kind === "appointment"
                ? t("appointmentPace")
                : t("whatsappPace", { count: WHATSAPP_MESSAGES_PER_RUN })}
            </p>
          </div>
        )}

        {automated && (
          <div className="flex flex-col gap-1">
            <p className="text-petroleum-700 text-sm font-medium">
              {tType(kind)} ·{" "}
              {appointmentTrigger(trigger) ??
                (trigger.event
                  ? tTrigger(
                      `event.${triggerEventKey(trigger.event, state.channel)}`,
                    )
                  : "")}
              {trigger.event === "after_booking"
                ? ` (${trigger.days ?? 0} ${tTrigger("daysAfter")})`
                : trigger.event === "first_visit"
                  ? ` (${tTrigger("hoursAfterFirstVisit", { hours: trigger.hours ?? 0 })})`
                  : ""}
            </p>
            <p className="text-petroleum-400 text-xs">{t("activateHint")}</p>
            {kind === "appointment" && (
              <p className="text-petroleum-400 text-xs">
                {tTrigger("appointment.rules")}
              </p>
            )}
            {whatsapp && trigger.event === "newsletter_subscribed" && (
              <>
                <p className="text-petroleum-400 text-xs">
                  {tTrigger("eventDesc.newsletter_subscribedWhatsApp")}
                </p>
                <p className="text-petroleum-400 text-xs">
                  {t("whatsappConsentNote")}
                </p>
              </>
            )}
          </div>
        )}

        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
            <Button
              variant="outline"
              size="md"
              disabled={disabled}
              onClick={() => void run("test", onTest)}
            >
              {busy === "test" ? t("sendingTest") : t("sendTest")}
            </Button>
            {whatsapp && (
              <p className="text-petroleum-400 text-xs">
                {t("whatsappTestHint")}
              </p>
            )}
          </div>
          <Button
            id={GO_BUTTON}
            size="md"
            className="sm:shrink-0"
            // Nobody to send to now; an automated one waits for people.
            disabled={disabled || (!automated && count === 0)}
            onClick={() => setAsking(true)}
          >
            {automated ? t("activate") : t("sendNow")}
          </Button>
        </div>
      </section>

      {asking && (
        <ConfirmDialog
          title={automated ? t("confirmActivate") : t("confirmSend", { count })}
          body={automated ? t("confirmActivateBody") : t("confirmSendBody")}
          yesLabel={automated ? t("confirmActivateYes") : t("confirm")}
          yesVariant="solid"
          workingLabel={automated ? t("activating") : t("sending")}
          noLabel={t("cancel")}
          returnTo={GO_BUTTON}
          busy={disabled}
          onCancel={() => setAsking(false)}
          onConfirm={() =>
            void run(automated ? "activate" : "send", async () => {
              // A refusal is told on the page, so the question goes either way.
              await (automated ? onActivate() : onSendNow());
              setAsking(false);
            })
          }
        />
      )}
    </div>
  );
}
