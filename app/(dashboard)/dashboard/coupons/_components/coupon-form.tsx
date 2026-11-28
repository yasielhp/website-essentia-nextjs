"use client";

import { useEffect, useMemo, useReducer, useRef, useState } from "react";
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
  blockedErrors,
  emptyForm,
  formFromView,
  inputFromForm,
  isDirty,
  toggleId,
  toggleService,
  typedCode,
  type BadDates,
  type CouponFormState,
} from "@/lib/coupons/form-state";
import { canSave, initialUi, reduce } from "@/lib/coupons/form-outcome";
import {
  makeFormat,
  neverApplies,
  summarize,
} from "@/lib/coupons/form-summary";
import { submitCoupon } from "@/lib/coupons/form-submit";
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
 * Whether each date box holds something the browser could not make a day of.
 * A half-typed date reports an empty value, which the form would read as "no
 * date"; only the box itself knows (`validity.badInput`).
 */
function readBadDates(form: HTMLFormElement | null): BadDates {
  const bad = (name: string) =>
    form?.querySelector<HTMLInputElement>(`input[name="${name}"]`)?.validity
      .badInput === true;
  return { startsOn: bad("startsOn"), endsOn: bad("endsOn") };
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

  // Everything the page shows and how it changes lives in one reducer
  // (`form-outcome.ts`), so a save, a switch and a keystroke each change what
  // is THERE, never a copy a handler captured earlier.
  const [ui, dispatch] = useReducer(reduce, undefined, () =>
    initialUi(
      coupon ? formFromView(coupon, locale) : emptyForm(),
      coupon?.updatedAt ?? null,
    ),
  );
  const { initial, state, errors, notice, submitting } = ui;
  const [asking, setAsking] = useState(false);
  // The reload button leaves ON PURPOSE: the unsaved-changes guard has to stand
  // down first (its `beforeunload` question would otherwise stop it), and the
  // reload happens in an effect, after the guard has let go.
  const [reloadAsked, setReloadAsked] = useState(false);
  const inFlight = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);

  const dirty = isDirty(state, initial);
  const guard = useUnsavedGuard(dirty && !submitting && !ui.leaving);

  useEffect(() => {
    if (reloadAsked && ui.leaving) window.location.reload();
  }, [reloadAsked, ui.leaving]);

  // A coupon for everyone never reads the segments; one for a segment does.
  useEffect(() => {
    if (state.who === "segment") onNeedSegments();
  }, [state.who, onNeedSegments]);

  function change(patch: Partial<CouponFormState>, clears: CouponField[] = []) {
    dispatch({ type: "edit", patch, clears });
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

  async function handleSubmit(e: React.SyntheticEvent) {
    e.preventDefault();
    if (inFlight.current || !canSave(ui)) return;

    // What the form can see is wrong, half-typed dates included (the box
    // knows; the state reads it as "no date").
    const early = blockedErrors(state, readBadDates(formRef.current));
    const submitted = state;
    const built = inputFromForm(submitted);
    const bounds = {
      startsAt: built.ok ? built.input.startsAt : null,
      endsAt: built.ok ? built.input.endsAt : null,
    };
    if (early) {
      dispatch({
        type: "outcome",
        outcome: { kind: "blocked", errors: early },
        creating: !coupon,
        submitted,
        bounds,
      });
      focusFirstError(formRef.current);
      return;
    }

    inFlight.current = true;
    dispatch({ type: "submit" });
    const outcome = await submitCoupon({
      state: submitted,
      target,
      token: getAccessToken(),
      actions: { create: createCoupon, update: updateCoupon },
      knownSegmentIds:
        segments.status === "ready" ? segments.segments.map((s) => s.id) : null,
      expectedUpdatedAt: ui.expectedAt,
    });
    inFlight.current = false;
    dispatch({
      type: "outcome",
      outcome,
      creating: !coupon,
      submitted,
      bounds,
    });

    if (outcome.kind === "blocked" || outcome.kind === "refused") {
      focusFirstError(formRef.current);
    } else if (outcome.kind === "saved") {
      notifySuccess(t(coupon ? "toasts.saved" : "toasts.created"));
      if (!coupon) router.push(COUPONS_PATH);
    }
  }

  const title = coupon
    ? t("form.editTitle", { code: initial.code })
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

      {ui.banner && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-yellow-50 px-4 py-3"
        >
          <p className="text-sm text-yellow-800">
            {t(ui.banner === "stale" ? "errors.stale" : "errors.timeout")}
          </p>
          <Button
            variant="outline"
            onClick={() => {
              if (!coupon) {
                router.push(COUPONS_PATH);
                return;
              }
              dispatch({ type: "leave" });
              setReloadAsked(true);
            }}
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
                required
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
                required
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
                required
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
                  // The code as last saved: after a save that changed it, the
                  // switch is named for the new one (the crumb above keeps
                  // the old until the page is reloaded).
                  code={initial.code}
                  active={state.active}
                  disabled={submitting}
                  onBusy={(busy) => dispatch({ type: "switching", busy })}
                  onChanged={(active, updatedAt) =>
                    dispatch({ type: "switched", active, updatedAt })
                  }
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
                hasCustom={state.customEligibility !== null}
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
            <div className="bg-petroleum-50 text-petroleum-700 rounded-2xl p-5 text-sm">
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
              <Button type="submit" disabled={!canSave(ui)}>
                {submitting ? t("form.saving") : t("form.save")}
              </Button>
            </>
          )}
        </div>
      </form>
    </div>
  );
}
