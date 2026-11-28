"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { MultiOptionSelect } from "@/components/ui/multi-option-select";
import { OptionSelect } from "@/components/ui/option-select";
import type { ValidationKey, WhoChoice } from "@/lib/coupons/form-state";
import {
  conditionChanges,
  conditionValue,
  type ConditionKey,
} from "@/lib/coupons/select-options";
import { ErrorLine } from "./field";
import type { SegmentsLoad } from "./use-coupon-data";

const RADIO = "accent-petroleum-700 size-4";

/**
 * "Who can use it": everyone, clients who meet conditions (new clients,
 * subscribed to the newsletter, or both), or a saved segment of Campaigns.
 *
 * Two more states exist only when a stored coupon is in them, and are not
 * offered otherwise: CUSTOM conditions the form cannot build (a language,
 * services booked, a last booking), which are kept exactly as they are and
 * stay a choice (`hasCustom`) even after another is picked, and UNREADABLE, a value the server could not read, which reaches nobody and has
 * to be replaced by an explicit choice before the coupon can be saved.
 */
export function WhoPicker({
  who,
  hasCustom,
  newClients,
  newsletterOnly,
  segmentId,
  segments,
  error,
  disabled,
  onWho,
  onNewClients,
  onNewsletterOnly,
  onSegment,
  onRetrySegments,
}: {
  who: WhoChoice;
  /**
   * The coupon holds conditions the form cannot build. The choice stays
   * offered for as long as it does, so picking "everyone" to look is never a
   * way to lose them without a way back.
   */
  hasCustom: boolean;
  newClients: boolean;
  newsletterOnly: boolean;
  segmentId: string;
  segments: SegmentsLoad;
  error?: ValidationKey;
  disabled: boolean;
  onWho: (choice: Exclude<WhoChoice, "unreadable">) => void;
  onNewClients: (value: boolean) => void;
  onNewsletterOnly: (value: boolean) => void;
  onSegment: (id: string) => void;
  onRetrySegments: () => void;
}) {
  const t = useTranslations("dashboard.coupons.whoPicker");
  const choices: Exclude<WhoChoice, "unreadable">[] = [
    "everyone",
    "conditions",
    "segment",
    ...(hasCustom || who === "custom" ? (["custom"] as const) : []),
  ];

  const segmentList = segments.status === "ready" ? segments.segments : [];
  const segmentGone =
    who === "segment" &&
    segmentId !== "" &&
    segments.status === "ready" &&
    !segmentList.some((s) => s.id === segmentId);

  return (
    <fieldset
      className="flex flex-col gap-3"
      aria-describedby={error ? "coupon-who-error" : undefined}
    >
      <legend className="sr-only">{t("legend")}</legend>

      {who === "unreadable" && (
        <p
          role="alert"
          className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {t("unreadable")}
        </p>
      )}

      {choices.map((choice) => (
        <div key={choice} className="flex flex-col gap-3">
          <label className="flex cursor-pointer items-start gap-2.5">
            <input
              type="radio"
              name="coupon-who"
              value={choice}
              checked={who === choice}
              disabled={disabled}
              onChange={() => onWho(choice)}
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

          {choice === "conditions" && who === "conditions" && (
            <div className="flex flex-col gap-1.5 pl-6.5">
              <label
                htmlFor="coupon-who-conditions"
                className="text-petroleum-500 text-xs font-medium"
              >
                {t("conditionsLabel")}
              </label>
              <MultiOptionSelect<ConditionKey>
                id="coupon-who-conditions"
                value={conditionValue(newClients, newsletterOnly)}
                options={[
                  {
                    value: "new",
                    label: t("newClients"),
                    desc: t("newClientsHelp"),
                  },
                  {
                    value: "newsletter",
                    label: t("newsletter"),
                    desc: t("newsletterHelp"),
                  },
                ]}
                placeholder={t("conditionsPlaceholder")}
                disabled={disabled}
                onChange={(next) => {
                  // Only what changed is told to the form.
                  const changes = conditionChanges(
                    newClients,
                    newsletterOnly,
                    next,
                  );
                  if (changes.newClients !== undefined) {
                    onNewClients(changes.newClients);
                  }
                  if (changes.newsletterOnly !== undefined) {
                    onNewsletterOnly(changes.newsletterOnly);
                  }
                }}
              />
            </div>
          )}

          {choice === "segment" && who === "segment" && (
            <div className="ml-6 flex flex-col gap-2">
              {segments.status === "failed" && (
                <div className="flex flex-wrap items-center gap-3 rounded-xl bg-yellow-50 px-4 py-3">
                  <p role="alert" className="text-sm text-yellow-800">
                    {t("segmentsFailed")}
                  </p>
                  <Button variant="outline" size="sm" onClick={onRetrySegments}>
                    {t("retry")}
                  </Button>
                </div>
              )}
              {(segments.status === "loading" ||
                segments.status === "idle") && (
                <div
                  role="status"
                  aria-label={t("segmentsLoading")}
                  className="bg-sand-100 h-10 animate-pulse rounded-xl"
                />
              )}
              {segments.status === "ready" && segmentList.length === 0 && (
                <p className="text-petroleum-500 text-sm">{t("noSegments")}</p>
              )}
              {segments.status === "ready" && segmentList.length > 0 && (
                <OptionSelect<string>
                  id="coupon-segment"
                  value={segmentId}
                  options={segmentList.map((s) => ({
                    value: s.id,
                    label: s.name,
                  }))}
                  onChange={onSegment}
                  disabled={disabled}
                  ariaLabel={t("segmentLabel")}
                  placeholder={t("segmentPlaceholder")}
                />
              )}
              {segmentGone && (
                <p role="alert" className="text-sm text-red-700">
                  {t("segmentGone")}
                </p>
              )}
              <p className="text-petroleum-400 text-xs">{t("segmentHelp")}</p>
            </div>
          )}
        </div>
      ))}

      {error && <ErrorLine id="coupon-who-error" code={error} />}
    </fieldset>
  );
}
