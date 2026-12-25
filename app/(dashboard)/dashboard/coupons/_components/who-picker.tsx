"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { MultiOptionSelect } from "@/components/ui/multi-option-select";
import { OptionSelect } from "@/components/ui/option-select";
import type { ValidationKey, WhoChoice } from "@/lib/coupons/form-state";
import { SEGMENTS_PATH } from "@/lib/coupons/routes";
import {
  conditionChanges,
  conditionValue,
  eligibilityErrorTarget,
  whoChoices,
  type ConditionKey,
  type WhoOption,
} from "@/lib/coupons/select-options";
import { ErrorLine } from "./field";
import type { SegmentsLoad } from "./use-coupon-data";

/**
 * "Who can use it": everyone, clients who meet conditions (new clients,
 * subscribed to the newsletter, or both), or a saved segment of Campaigns.
 * The choice is a select with a visible label, each option with its
 * explanation, and `onWho(choice)` is its change; what the choice needs (the
 * conditions, the segment) is drawn under it, as a select too.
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
  /** Empty while she has not chosen. */
  who: WhoChoice | "";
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
  onWho: (choice: WhoOption) => void;
  onNewClients: (value: boolean) => void;
  onNewsletterOnly: (value: boolean) => void;
  onSegment: (id: string) => void;
  onRetrySegments: () => void;
}) {
  const t = useTranslations("dashboard.coupons.whoPicker");
  const choices = whoChoices(hasCustom, who);
  // The error marks the select it is about, and only that one.
  const aimed = eligibilityErrorTarget(error);
  const aim = (target: "who" | "conditions" | "segment") => ({
    ariaDescribedBy: aimed === target ? "coupon-who-error" : undefined,
    invalid: aimed === target,
  });
  const filterWords = {
    searchLabel: t("searchLabel"),
    searchPlaceholder: t("searchPlaceholder"),
    emptyText: t("noMatches"),
  };

  const segmentList = segments.status === "ready" ? segments.segments : [];
  const segmentGone =
    who === "segment" &&
    segmentId !== "" &&
    segments.status === "ready" &&
    !segmentList.some((s) => s.id === segmentId);

  return (
    <div className="flex flex-col gap-4">
      {who === "unreadable" && (
        <p
          role="alert"
          className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {t("unreadable")}
        </p>
      )}

      <div className="flex flex-col gap-1.5">
        <label
          htmlFor="coupon-who"
          className="text-petroleum-500 text-xs font-medium"
        >
          {t("label")}
        </label>
        <OptionSelect<string>
          id="coupon-who"
          // An unreadable value matches no option, so the select shows its
          // placeholder: nothing is chosen until she chooses.
          value={who === "unreadable" ? "" : who}
          options={choices.map((choice) => ({
            value: choice,
            label: t(`choice.${choice}`),
            desc: t(`choiceHelp.${choice}`),
          }))}
          onChange={(choice) => onWho(choice as WhoOption)}
          placeholder={t("placeholder")}
          disabled={disabled}
          // The choice shows or hides what is below it: arrows move through the
          // list, and a choice is made by activating an option.
          commitOnArrows={false}
          // The last section of the form: a list opening downward would run
          // past the end of the page, so it opens above.
          placement="top"
          {...aim("who")}
          {...filterWords}
        />
      </div>

      {who === "conditions" && (
        <div className="flex flex-col gap-1.5">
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
            placement="top"
            {...aim("conditions")}
            {...filterWords}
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

      {who === "segment" && (
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="coupon-segment"
            className="text-petroleum-500 text-xs font-medium"
          >
            {t("segmentLabel")}
          </label>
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
          {(segments.status === "loading" || segments.status === "idle") && (
            <div
              role="status"
              aria-label={t("segmentsLoading")}
              className="bg-sand-100 h-10 animate-pulse rounded-xl"
            />
          )}
          {segments.status === "ready" && segmentList.length === 0 && (
            <p className="text-petroleum-500 text-sm">
              {t.rich("noSegments", {
                // Where segments are made: the link leaves the form (the
                // unsaved-changes question asks first if something was typed).
                link: (chunks) => (
                  <Link
                    href={SEGMENTS_PATH}
                    className="text-petroleum-700 font-medium underline underline-offset-2"
                  >
                    {chunks}
                  </Link>
                ),
              })}
            </p>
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
              placeholder={t("segmentPlaceholder")}
              placement="top"
              {...aim("segment")}
              {...filterWords}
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

      {error && <ErrorLine id="coupon-who-error" code={error} />}
    </div>
  );
}
