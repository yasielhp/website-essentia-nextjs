"use client";

import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { OptionSelect } from "@/components/ui/option-select";
import { ToggleRow } from "@/components/dashboard/toggle-row";
import { INPUT_CLASS } from "@/constants/form-styles";
import { createCoupon, updateCoupon } from "@/actions/coupons";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import { getAccessToken } from "@/lib/client-session";
import { notifySuccess } from "@/lib/feedback";
import { enterWouldSubmit } from "@/utils/enter-key";
import { formatAmountInput } from "@/utils/parse-amount";
import {
  blockedErrors,
  emptyForm,
  endDatePassed,
  formFromView,
  inputFromForm,
  isDirty,
  toggleId,
  toggleService,
  typedCode,
  type BadDates,
  type CouponFormState,
  type DiscountType,
} from "@/lib/coupons/form-state";
import {
  canSave,
  discardQuestion,
  initialUi,
  reduce,
} from "@/lib/coupons/form-outcome";
import {
  makeFormat,
  neverApplies,
  summarize,
} from "@/lib/coupons/form-summary";
import { submitCoupon } from "@/lib/coupons/form-submit";
import { standingOf } from "@/lib/coupons/standing";
import { COUPONS_PATH } from "@/lib/coupons/routes";
import type { CouponField } from "@/lib/coupons/input";
import type { CouponView } from "@/lib/coupons/read";
import { MessagePageHeader } from "../../settings/messages/email/page-parts";
import { ConfirmDialog } from "../../settings/messages/email/confirm-dialog";
import { closeDecision } from "../../settings/messages/whatsapp/close-decision";
import { CouponStateSwitch } from "./coupon-state-switch";
import { ErrorLine, Field, Section } from "./field";
import { ScopePicker } from "./scope-picker";
import type { ScopeLoad, SegmentsLoad } from "./use-coupon-data";
import { WhoPicker } from "./who-picker";

/**
 * The form's id: the header, which is outside the `<form>`, has its Save button
 * say which form it submits (`form=`). Pressing it is the only way to save:
 * Enter in a box does not submit (`enterWouldSubmit`).
 */
const FORM_ID = "coupon-form";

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
 * cards in ONE column, with the summary of what is being written at the foot
 * of it, after the last section. Cancel and Save are in the HEADER, with the title,
 * so they are in reach however far down the form is; the header is outside the
 * `<form>`, which is why the form has an id and Save is a submit button of it
 * (`form=`). What a press of Save answers (a notice, or a line saying there is
 * something to fix) is drawn right under the header, where the buttons are;
 * the field errors stay under their inputs. Cancel asks before throwing away
 * what was typed, and so does a link that leaves the page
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
  // One clock for what the page says about dates (a past end, the pill).
  const [now] = useState(() => new Date());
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

  const question = discardQuestion(asking, guard.pending);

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

  // The coupon as saved: off, on, or on but not working now (the pill).
  const standing = standingOf(initial, coupon?.uses ?? 0, now);

  const title = coupon
    ? t("form.editTitle", { code: initial.code })
    : t("form.newTitle");

  return (
    <div className="flex flex-col gap-6">
      <MessagePageHeader
        title={title}
        status={
          coupon
            ? standing.kind === "off"
              ? { text: t("form.statusOff"), tone: "default" }
              : standing.kind === "blocked"
                ? // On, but it cannot work now: amber, saying why.
                  {
                    text: t(`form.statusBlocked.${standing.reason}`),
                    tone: "warning",
                  }
                : { text: t("form.statusOn"), tone: "custom" }
            : null
        }
        actions={
          <>
            <Button
              id="coupon-cancel-button"
              variant="ghost"
              onClick={requestClose}
              disabled={submitting}
            >
              {tCommon("cancel")}
            </Button>
            <Button type="submit" form={FORM_ID} disabled={!canSave(ui)}>
              {submitting ? t("form.saving") : t("form.save")}
            </Button>
          </>
        }
      />

      {/* What pressing Save answered, where Save is: a refusal that has no
          field to sit under, or a line saying the fields marked below need a
          look (focus goes to the first of them). */}
      {notice && (
        <p
          role="alert"
          className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {t(`errors.${notice}`)}
        </p>
      )}
      {!notice && Object.keys(errors).length > 0 && (
        <p
          role="alert"
          className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {t("errors.fieldsToFix")}
        </p>
      )}

      {/* The one question, for Cancel and for a link the guard stopped: a
          modal, so nothing behind it can be pressed and focus starts on the
          safe answer. Never two at once (`discardQuestion`). */}
      {question && (
        <ConfirmDialog
          title={t("form.discardTitle")}
          body={t("form.discardBody")}
          yesLabel={t("form.discardYes")}
          workingLabel={t("form.discardYes")}
          noLabel={t("form.discardKeep")}
          returnTo="coupon-cancel-button"
          busy={false}
          onCancel={() => {
            if (question === "link") guard.stay();
            setAsking(false);
          }}
          onConfirm={() => {
            setAsking(false);
            if (question === "link") guard.leave();
            else closeToList();
          }}
        />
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
        id={FORM_ID}
        ref={formRef}
        onSubmit={handleSubmit}
        // Enter in a box never saves the form: Save is in the header and is the
        // only way (an Enter at the end of the name, or to end a search in a
        // select's filter box, must not write the coupon).
        onKeyDown={(e) => {
          if (enterWouldSubmit(e.key, e.target as HTMLElement)) {
            e.preventDefault();
          }
        }}
        noValidate
        className="flex flex-col gap-6"
      >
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
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="coupon-discount-type"
                className="text-petroleum-500 text-xs font-medium"
              >
                {t("discount.typeLabel")}
              </label>
              <OptionSelect<DiscountType | "">
                id="coupon-discount-type"
                value={state.discountType}
                placeholder={tCommon("selectOption")}
                invalid={Boolean(errors.discountType)}
                ariaDescribedBy={
                  errors.discountType ? "coupon-discount-type-error" : undefined
                }
                options={(["percent", "fixed"] as const).map((type) => ({
                  value: type,
                  label: t(`discount.type.${type}`),
                }))}
                // Switching the type clears the figure typed for the other
                // one (10 is a percent, not 10 euros): arrows only move
                // through the list, and a choice is made by activating an
                // option.
                onChange={(type) =>
                  change({ discountType: type, discountValue: "" }, [
                    "discountType",
                    "discountValue",
                  ])
                }
                disabled={submitting}
                commitOnArrows={false}
                placement="auto"
                searchLabel={t("scope.searchLabel")}
                searchPlaceholder={t("scope.searchPlaceholder")}
                emptyText={t("scope.noMatches")}
              />
              {errors.discountType && (
                <ErrorLine
                  id="coupon-discount-type-error"
                  code={errors.discountType}
                />
              )}
            </div>
            {/* The figure's box says what it takes, so it waits for the type. */}
            {state.discountType !== "" && (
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
            )}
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
                    change({ startsOn: e.target.value }, ["startsAt", "endsAt"])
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
            {endDatePassed(state.endsOn, now) && (
              // Information, not a refusal: an old coupon can be kept off
              // with its dates as they are.
              <p role="status" className="text-xs text-yellow-800">
                {t("limits.endsPassed")}
              </p>
            )}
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

          <aside className="flex flex-col gap-3">
            <p className="text-petroleum-500 text-xs font-medium">
              {t("summary.heading")}
            </p>
            <div className="bg-petroleum-50 text-petroleum-700 rounded-2xl p-5 text-sm">
              {summary ? (
                <p>{summary}</p>
              ) : (
                <p className="text-petroleum-400">
                  {t(
                    state.discountValue.trim() !== "" &&
                      (state.discountType === "" ||
                        state.scope === "" ||
                        state.who === "")
                      ? "summary.choose"
                      : "summary.empty",
                  )}
                </p>
              )}
            </div>
            <p className="text-petroleum-400 text-xs">
              {t("summary.notStacked")}
            </p>
          </aside>
        </div>
      </form>
    </div>
  );
}
