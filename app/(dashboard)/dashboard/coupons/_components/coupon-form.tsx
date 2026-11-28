"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ToggleRow } from "@/components/dashboard/toggle-row";
import { INPUT_CLASS } from "@/constants/form-styles";
import { createCoupon, updateCoupon } from "@/actions/coupons";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { useDialogFocus } from "@/hooks/use-dialog-focus";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import { getAccessToken } from "@/lib/client-session";
import { notifySuccess } from "@/lib/feedback";
import { formatAmountInput } from "@/utils/parse-amount";
import {
  emptyForm,
  formFromView,
  inputFromForm,
  isDirty,
  toggleId,
  toggleService,
  typedCode,
  type CouponFormState,
  type FormErrors,
} from "@/lib/coupons/form-state";
import {
  makeFormat,
  neverApplies,
  summarize,
} from "@/lib/coupons/form-summary";
import { submitCoupon, type ErrorKey } from "@/lib/coupons/form-submit";
import { COUPONS_PATH } from "@/lib/coupons/routes";
import type { CouponField } from "@/lib/coupons/input";
import type { CouponView } from "@/lib/coupons/read";
import {
  MessagePageHeader,
  UnsavedBar,
} from "../../settings/messages/email/page-parts";
import { closeDecision } from "../../settings/messages/whatsapp/close-decision";
import { CouponStateSwitch } from "./coupon-state-switch";
import { Field, Section } from "./field";
import { ScopePicker } from "./scope-picker";
import type { ScopeLoad, SegmentsLoad } from "./use-coupon-data";
import { WhoPicker } from "./who-picker";

/** "Discard this coupon?" in the footer; focus goes to keeping and back to Cancel. */
function DiscardBar({
  onKeep,
  onDiscard,
}: {
  onKeep: () => void;
  onDiscard: () => void;
}) {
  const tForm = useTranslations("dashboard.coupons.form");
  const ref = useRef<HTMLDivElement>(null);
  useDialogFocus(ref, () => document.getElementById("coupon-cancel-button"));
  return (
    <div
      ref={ref}
      role="alertdialog"
      aria-label={tForm("discardConfirm")}
      className="flex w-full flex-wrap items-center justify-between gap-3"
    >
      <p className="text-petroleum-700 text-sm font-medium">
        {tForm("discardConfirm")}
      </p>
      <div className="flex gap-2">
        <Button variant="outline" onClick={onKeep}>
          {tForm("discardKeep")}
        </Button>
        <Button variant="danger" onClick={onDiscard}>
          {tForm("discardYes")}
        </Button>
      </div>
    </div>
  );
}

/** Moves the cursor to the first field that was refused, or brings the first message into view. */
function focusFirstError(form: HTMLFormElement | null) {
  // The errors render on the next frame; look for the flagged field then.
  requestAnimationFrame(() => {
    const field = form?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (field) {
      field.focus();
      return;
    }
    form
      ?.querySelector<HTMLElement>('[role="alert"]')
      ?.scrollIntoView({ block: "center" });
  });
}

/**
 * The page of a coupon: new, or an existing one prefilled. Sections in white
 * cards on the left, the summary of what is being written on the right (under
 * the sections on a phone), Cancel and Save at the end. Cancel asks before
 * throwing away what was typed, and so does a link that leaves the page
 * (`useUnsavedGuard`).
 *
 * All the deciding is in `app/lib/coupons/` (what each field means, what is
 * sent, what each answer of the server becomes): this file only draws it and
 * presses the buttons. Nothing is sent that the strict schema of the actions
 * would refuse, and what the server still refuses (a code taken, a service
 * that is gone) is shown under its field.
 *
 * `codeLocked`: the coupon has been used, so its code cannot change (the
 * server refuses it and says `code_locked`); the field is read-only and says
 * why.
 */
export function CouponForm({
  coupon,
  codeLocked,
  scope,
  segments,
  onRetryScope,
  onNeedSegments,
  onRetrySegments,
}: {
  coupon: CouponView | null;
  codeLocked: boolean;
  scope: ScopeLoad;
  segments: SegmentsLoad;
  onRetryScope: () => void;
  onNeedSegments: () => void;
  onRetrySegments: () => void;
}) {
  const t = useTranslations("dashboard.coupons");
  const tCommon = useTranslations("dashboard.common");
  const locale = useDashboardLocale();
  const router = useRouter();

  const [initial, setInitial] = useState<CouponFormState>(() =>
    coupon ? formFromView(coupon, locale) : emptyForm(),
  );
  const [state, setState] = useState<CouponFormState>(initial);
  const [errors, setErrors] = useState<FormErrors>({});
  const [notice, setNotice] = useState<ErrorKey | null>(null);
  // Why the save needs the page (or the list) looked at again: no answer came
  // ("maybe"), the coupon changed since the form opened ("stale"), or a
  // creation that got no answer is now found with its code taken ("taken",
  // which is almost surely the first try's own coupon).
  const [reloadFor, setReloadFor] = useState<
    "maybe" | "stale" | "taken" | null
  >(null);
  // A creation of this form already got no answer: a second try could write a
  // second coupon, so the form stops offering to save and sends her to the list.
  const [createMaybe, setCreateMaybe] = useState(false);
  // What the form was shown, sent with every edit so the server can tell it
  // is still the same coupon. A save or a switch moves it forward.
  const [expectedAt, setExpectedAt] = useState<string | null>(
    coupon?.updatedAt ?? null,
  );
  const [submitting, setSubmitting] = useState(false);
  const [saved, setSaved] = useState(false);
  const [asking, setAsking] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  const dirty = isDirty(state, initial);
  const guard = useUnsavedGuard(dirty && !submitting && !saved);

  // A coupon for everyone never reads the segments; one for a segment does.
  useEffect(() => {
    if (state.who === "segment") onNeedSegments();
  }, [state.who, onNeedSegments]);

  function change(patch: Partial<CouponFormState>, clears: CouponField[] = []) {
    setState((now) => ({ ...now, ...patch }));
    setErrors((now) => {
      if (clears.length === 0) return now;
      const next = { ...now };
      for (const field of clears) delete next[field];
      return next;
    });
    setNotice(null);
  }

  // What the summary may name: the services and session types read, and the segments.
  const names = useMemo(() => {
    const services: Record<string, string> = {};
    const tiers: Record<string, string> = {};
    if (scope.status === "ready") {
      for (const service of scope.services) {
        services[service.id] = service.title;
        for (const tier of service.tiers) tiers[tier.id] = tier.label;
      }
    }
    const segmentNames: Record<string, string> = {};
    if (segments.status === "ready") {
      for (const s of segments.segments) segmentNames[s.id] = s.name;
    }
    return { services, tiers, segments: segmentNames };
  }, [scope, segments]);

  const summary = summarize(
    state,
    names,
    (key, values) => t(`summary.${key}`, values),
    makeFormat(locale),
  );
  const never = neverApplies(
    state,
    scope.status === "ready" ? scope.services : null,
  );

  const target = coupon
    ? ({ kind: "update", id: coupon.id } as const)
    : ({ kind: "create" } as const);
  const closeToList = () => router.push(COUPONS_PATH);

  function requestClose() {
    const decision = closeDecision({ dirty, submitting });
    if (decision === "close") closeToList();
    else if (decision === "ask") setAsking(true);
  }

  // Saving again would only repeat what the banner already said: after a
  // coupon changed under the form, or a creation whose answer is unknown.
  const blocked = reloadFor === "stale" || reloadFor === "taken" || createMaybe;

  async function handleSubmit(e: React.SyntheticEvent) {
    e.preventDefault();
    if (submitting || blocked) return;
    setNotice(null);
    setReloadFor(null);
    setSubmitting(true);

    const outcome = await submitCoupon({
      state,
      target,
      token: getAccessToken(),
      actions: { create: createCoupon, update: updateCoupon },
      knownSegmentIds:
        segments.status === "ready" ? segments.segments.map((s) => s.id) : null,
      expectedUpdatedAt: expectedAt,
      afterTimeout: createMaybe,
    });

    switch (outcome.kind) {
      case "blocked":
        setErrors(outcome.errors);
        setSubmitting(false);
        focusFirstError(formRef.current);
        return;
      case "refused":
        setErrors(outcome.errors);
        setNotice(outcome.notice);
        setSubmitting(false);
        focusFirstError(formRef.current);
        return;
      case "maybe":
        if (!coupon) setCreateMaybe(true);
        setReloadFor("maybe");
        setSubmitting(false);
        return;
      case "stale":
        setReloadFor("stale");
        setSubmitting(false);
        return;
      case "takenAfterTimeout":
        setReloadFor("taken");
        setSubmitting(false);
        return;
      case "saved": {
        setErrors({});
        notifySuccess(t(coupon ? "toasts.saved" : "toasts.created"));
        if (!coupon) {
          // Leaving: nothing is unsaved any more, so the guard stands down.
          setSaved(true);
          router.push(COUPONS_PATH);
          return;
        }
        // An edit stays on the page: what was saved is the new baseline, so
        // nothing says "unsaved" and the instants kept are the ones written.
        const built = inputFromForm(state);
        const next = {
          ...state,
          code: outcome.code,
          originalStartsAt: built.ok ? built.input.startsAt : null,
          originalEndsAt: built.ok ? built.input.endsAt : null,
        };
        setInitial(next);
        setState(next);
        setExpectedAt(outcome.updatedAt);
        setSubmitting(false);
        return;
      }
    }
  }

  const title = coupon
    ? t("form.editTitle", { code: coupon.code })
    : t("form.newTitle");

  return (
    <div className="flex flex-col gap-6">
      <MessagePageHeader
        title={title}
        status={
          coupon
            ? initial.active
              ? { text: t("form.statusOn"), tone: "custom" }
              : { text: t("form.statusOff"), tone: "default" }
            : null
        }
      />

      {guard.pending && (
        <UnsavedBar onStay={guard.stay} onLeave={guard.leave} />
      )}

      {reloadFor && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-yellow-50 px-4 py-3"
        >
          <p className="text-sm text-yellow-800">
            {t(
              reloadFor === "stale"
                ? "errors.stale"
                : reloadFor === "taken"
                  ? "errors.takenAfterTimeout"
                  : "errors.timeout",
            )}
          </p>
          <Button
            variant="outline"
            onClick={() =>
              coupon ? window.location.reload() : router.push(COUPONS_PATH)
            }
          >
            {coupon ? t("form.reload") : t("form.openList")}
          </Button>
        </div>
      )}

      <form
        ref={formRef}
        onSubmit={handleSubmit}
        noValidate
        className="flex flex-col gap-6"
      >
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="flex flex-col gap-6">
            <Section title={t("sections.identity")}>
              <Field
                id="coupon-code"
                label={t("code.label")}
                help={codeLocked ? t("code.locked") : t("code.help")}
                error={errors.code}
              >
                <input
                  id="coupon-code"
                  name="code"
                  type="text"
                  value={state.code}
                  onChange={(e) =>
                    change({ code: typedCode(e.target.value) }, ["code"])
                  }
                  readOnly={codeLocked}
                  aria-readonly={codeLocked || undefined}
                  disabled={submitting}
                  maxLength={32}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  placeholder="BIENVENIDA10"
                  className={`${INPUT_CLASS} font-mono tracking-wide ${
                    codeLocked ? "bg-sand-50" : ""
                  }`}
                />
              </Field>
              <Field
                id="coupon-name"
                label={t("name.label")}
                help={t("name.help")}
                error={errors.name}
              >
                <input
                  id="coupon-name"
                  name="name"
                  type="text"
                  value={state.name}
                  onChange={(e) => change({ name: e.target.value }, ["name"])}
                  disabled={submitting}
                  maxLength={80}
                  autoComplete="off"
                  className={INPUT_CLASS}
                />
              </Field>
            </Section>

            <Section
              title={t("sections.discount")}
              description={t("discount.description")}
            >
              <fieldset className="flex flex-wrap gap-x-6 gap-y-2">
                <legend className="sr-only">{t("discount.typeLegend")}</legend>
                {(["percent", "fixed"] as const).map((type) => (
                  <label
                    key={type}
                    className="flex cursor-pointer items-center gap-2"
                  >
                    <input
                      type="radio"
                      name="coupon-discount-type"
                      value={type}
                      checked={state.discountType === type}
                      disabled={submitting}
                      onChange={() =>
                        change({ discountType: type, discountValue: "" }, [
                          "discountValue",
                        ])
                      }
                      className="accent-petroleum-700 size-4"
                    />
                    <span className="text-petroleum-700 text-sm font-medium">
                      {t(`discount.type.${type}`)}
                    </span>
                  </label>
                ))}
              </fieldset>
              <Field
                id="coupon-discount"
                label={t(
                  state.discountType === "percent"
                    ? "discount.percentLabel"
                    : "discount.fixedLabel",
                )}
                help={t(
                  state.discountType === "percent"
                    ? "discount.percentHelp"
                    : "discount.fixedHelp",
                )}
                error={errors.discountValue}
              >
                <input
                  id="coupon-discount"
                  name="discountValue"
                  type="text"
                  inputMode={
                    state.discountType === "percent" ? "numeric" : "decimal"
                  }
                  value={state.discountValue}
                  onChange={(e) =>
                    change({ discountValue: e.target.value }, ["discountValue"])
                  }
                  disabled={submitting}
                  autoComplete="off"
                  placeholder={
                    state.discountType === "percent"
                      ? "10"
                      : formatAmountInput(7, locale)
                  }
                  className={INPUT_CLASS}
                />
              </Field>
              <p className="text-petroleum-400 text-xs">
                {t("discount.minimum")}
              </p>
              {never && never.blocked > 0 && (
                <p
                  role="status"
                  className="rounded-xl bg-yellow-50 px-4 py-3 text-xs text-yellow-800"
                >
                  {never.blocked === never.covered
                    ? t("discount.neverAll")
                    : t("discount.neverSome", {
                        blocked: never.blocked,
                        covered: never.covered,
                      })}
                </p>
              )}
            </Section>

            <Section
              title={t("sections.scope")}
              description={t("scope.description")}
            >
              <ScopePicker
                scope={state.scope}
                serviceIds={state.serviceIds}
                tierIds={state.tierIds}
                load={scope}
                error={errors.serviceIds ?? errors.tierIds}
                disabled={submitting}
                onScope={(choice) =>
                  change({ scope: choice }, ["serviceIds", "tierIds"])
                }
                onToggleService={(id) =>
                  change(
                    toggleService(
                      state,
                      id,
                      scope.status === "ready" ? scope.services : [],
                    ),
                    ["serviceIds", "tierIds"],
                  )
                }
                onToggleTier={(id) =>
                  change({ tierIds: toggleId(state.tierIds, id) }, [
                    "serviceIds",
                    "tierIds",
                  ])
                }
                onRemoveUnknown={(kind, id) =>
                  change(
                    kind === "service"
                      ? { serviceIds: state.serviceIds.filter((x) => x !== id) }
                      : { tierIds: state.tierIds.filter((x) => x !== id) },
                    ["serviceIds", "tierIds"],
                  )
                }
                onRetry={onRetryScope}
              />
            </Section>

            <Section title={t("sections.limits")}>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  id="coupon-max-redemptions"
                  label={t("limits.maxRedemptions")}
                  help={t("limits.maxRedemptionsHelp")}
                  error={errors.maxRedemptions}
                >
                  <input
                    id="coupon-max-redemptions"
                    name="maxRedemptions"
                    type="text"
                    inputMode="numeric"
                    value={state.maxRedemptions}
                    onChange={(e) =>
                      change({ maxRedemptions: e.target.value }, [
                        "maxRedemptions",
                      ])
                    }
                    disabled={submitting}
                    autoComplete="off"
                    placeholder={t("limits.noLimit")}
                    className={INPUT_CLASS}
                  />
                </Field>
                <Field
                  id="coupon-max-per-client"
                  label={t("limits.maxPerClient")}
                  help={t("limits.maxPerClientHelp")}
                  error={errors.maxPerClient}
                >
                  <input
                    id="coupon-max-per-client"
                    name="maxPerClient"
                    type="text"
                    inputMode="numeric"
                    value={state.maxPerClient}
                    onChange={(e) =>
                      change({ maxPerClient: e.target.value }, ["maxPerClient"])
                    }
                    disabled={submitting}
                    autoComplete="off"
                    className={INPUT_CLASS}
                  />
                </Field>
                <Field
                  id="coupon-starts-on"
                  label={t("limits.startsOn")}
                  error={errors.startsAt}
                >
                  <input
                    id="coupon-starts-on"
                    name="startsOn"
                    type="date"
                    value={state.startsOn}
                    onChange={(e) =>
                      change({ startsOn: e.target.value }, [
                        "startsAt",
                        "endsAt",
                      ])
                    }
                    disabled={submitting}
                    className={INPUT_CLASS}
                  />
                </Field>
                <Field
                  id="coupon-ends-on"
                  label={t("limits.endsOn")}
                  error={errors.endsAt}
                >
                  <input
                    id="coupon-ends-on"
                    name="endsOn"
                    type="date"
                    value={state.endsOn}
                    onChange={(e) =>
                      change({ endsOn: e.target.value }, ["startsAt", "endsAt"])
                    }
                    disabled={submitting}
                    className={INPUT_CLASS}
                  />
                </Field>
              </div>
              <p className="text-petroleum-400 text-xs">
                {t("limits.datesHelp")}
              </p>
              {coupon ? (
                // An edit never writes the switch, so an existing coupon's
                // is the real one, which saves at once.
                <CouponStateSwitch
                  couponId={coupon.id}
                  code={coupon.code}
                  active={state.active}
                  disabled={submitting}
                  onChanged={(active, updatedAt) => {
                    setInitial((now) => ({ ...now, active }));
                    setState((now) => ({ ...now, active }));
                    setExpectedAt(updatedAt);
                  }}
                />
              ) : (
                <ToggleRow
                  checked={state.active}
                  onToggle={() => change({ active: !state.active })}
                  label={t("limits.active")}
                  hint={t("limits.activeHint")}
                  disabled={submitting}
                />
              )}
            </Section>

            <Section
              title={t("sections.who")}
              description={t("whoPicker.description")}
            >
              <WhoPicker
                who={state.who}
                newClients={state.newClients}
                newsletterOnly={state.newsletterOnly}
                segmentId={state.segmentId}
                segments={segments}
                error={errors.eligibility}
                disabled={submitting}
                onWho={(choice) => change({ who: choice }, ["eligibility"])}
                onNewClients={(value) =>
                  change({ newClients: value }, ["eligibility"])
                }
                onNewsletterOnly={(value) =>
                  change({ newsletterOnly: value }, ["eligibility"])
                }
                onSegment={(id) => change({ segmentId: id }, ["eligibility"])}
                onRetrySegments={onRetrySegments}
              />
            </Section>
          </div>

          <aside className="flex flex-col gap-3 lg:sticky lg:top-6">
            <p className="text-petroleum-500 text-xs font-medium">
              {t("summary.heading")}
            </p>
            <div
              aria-live="polite"
              className="bg-petroleum-50 text-petroleum-700 rounded-2xl p-5 text-sm"
            >
              {summary ? (
                <p>{summary}</p>
              ) : (
                <p className="text-petroleum-400">{t("summary.empty")}</p>
              )}
            </div>
            <p className="text-petroleum-400 text-xs">
              {t("summary.notStacked")}
            </p>
          </aside>
        </div>

        {notice && (
          <p
            role="alert"
            className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700"
          >
            {t(`errors.${notice}`)}
          </p>
        )}

        <div className="flex justify-end gap-3">
          {asking ? (
            <DiscardBar
              onKeep={() => setAsking(false)}
              onDiscard={closeToList}
            />
          ) : (
            <>
              <Button
                id="coupon-cancel-button"
                variant="ghost"
                onClick={requestClose}
                disabled={submitting}
              >
                {tCommon("cancel")}
              </Button>
              <Button type="submit" disabled={submitting || blocked}>
                {submitting ? t("form.saving") : t("form.save")}
              </Button>
            </>
          )}
        </div>
      </form>
    </div>
  );
}
