"use client";

import {
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { OptionSelect } from "@/components/ui/option-select";
import { StepCard } from "@/components/dashboard/step-card";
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
  type FormErrors,
} from "@/lib/coupons/form-state";
import {
  canSave,
  discardQuestion,
  initialUi,
  reduce,
} from "@/lib/coupons/form-outcome";
import { makeFormat, neverApplies } from "@/lib/coupons/form-summary";
import {
  allAnswered,
  finishStep,
  initialSteps,
  STEP_IDS,
  stepErrors,
  stepOfErrors,
  stepView,
  type StepId,
} from "@/lib/coupons/form-steps";
import { submitCoupon } from "@/lib/coupons/form-submit";
import { COUPONS_PATH } from "@/lib/coupons/routes";
import type { CouponField } from "@/lib/coupons/input";
import type { CouponView } from "@/lib/coupons/read";
import { CompletedRow } from "../../bookings/new/completed-row";
import { MessagePageHeader } from "../../settings/messages/email/page-parts";
import { ConfirmDialog } from "../../settings/messages/email/confirm-dialog";
import { closeDecision } from "../../settings/messages/whatsapp/close-decision";
import { CouponStateSwitch } from "./coupon-state-switch";
import { ErrorLine, Field } from "./field";
import { ScopePicker } from "./scope-picker";
import { stepValues } from "./step-values";
import type { ScopeLoad, SegmentsLoad } from "./use-coupon-data";
import { WhoPicker } from "./who-picker";

/**
 * The form's id: the header, which is outside the `<form>`, has its Save button
 * say which form it submits (`form=`). Pressing it is the only way to save:
 * Enter in a box does not submit (`enterWouldSubmit`).
 */
const FORM_ID = "coupon-form";
const SAVE_ID = "coupon-save-button";

/**
 * Where the keyboard lands when a step opens: on what was refused, or on its
 * first control. With every step answered there is none: on Save.
 */
function focusStep(form: HTMLFormElement | null) {
  const target =
    form?.querySelector<HTMLElement>('[aria-invalid="true"]') ??
    form?.querySelector<HTMLElement>(
      'input:not([readonly]), [role="combobox"]',
    ) ??
    document.getElementById(SAVE_ID);
  target?.focus();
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
 * The page of a coupon, step by step as a booking and a campaign are (the
 * owner's, 2026-12-25): one card is open, and what was answered folds into a
 * line with «Cambiar» (`form-steps.ts`). A new coupon goes from step to step
 * and can be saved once all are answered; a saved
 * one opens with every step folded and «Guardar» at hand. A refusal opens the
 * step it is about and lands on the field.
 *
 * Cancel and Save are in the HEADER, outside the `<form>`, which is why the
 * form has an id and Save is a submit button of it (`form=`). A notice of what
 * a press of Save answered is drawn right under it. The switch that turns a
 * saved coupon on and off is under the header too, whatever step is open: it is
 * the only one there is (the list only says whether it is on). Cancel asks
 * before throwing away what was typed, and so does a link that leaves the page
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
  openAt,
}: {
  coupon: CouponView | null;
  codeLocked: boolean;
  scope: ScopeLoad;
  segments: SegmentsLoad;
  onRetryScope: () => void;
  onNeedSegments: () => void;
  onRetrySegments: () => void;
  /** The step to open on, instead of the one the coupon asks for. */
  openAt?: StepId;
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
  const [steps, setSteps] = useState(() => {
    const first = initialSteps(
      !coupon,
      blockedErrors(initial, { startsOn: false, endsOn: false }) ??
        (coupon?.segmentMissing ? { eligibility: "unknownSegment" } : null),
    );
    if (!openAt) return first;
    const open = STEP_IDS.indexOf(openAt);
    return { open, done: Math.max(first.done, open) };
  });
  /** Moves the focus once the step that was asked for is drawn. */
  const [landing, setLanding] = useState<object | null>(null);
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

  useEffect(() => {
    if (landing) focusStep(formRef.current);
  }, [landing]);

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

  const format = makeFormat(locale);
  const values = stepValues(state, names, t, format);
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

  /** The open step has something wrong: it stays, and says what. */
  function openIsWrong(): boolean {
    if (steps.open === null) return false;
    const wrong = stepErrors(steps.open, state, readBadDates(formRef.current));
    dispatch({ type: "judged", errors: wrong ?? {} });
    if (wrong) setLanding({});
    return wrong !== null;
  }

  function next() {
    if (submitting || openIsWrong()) return;
    setSteps(finishStep(steps));
    setLanding({});
  }

  /** «Cambiar»: a step that was answered is not left wrong behind it. */
  function reopen(step: number) {
    if (submitting) return;
    const answered = steps.open !== null && steps.open < steps.done;
    if (answered && openIsWrong()) return;
    setSteps({ ...steps, open: step });
    setLanding({});
  }

  /** Opens the first step that was refused. */
  function showRefused(refused: FormErrors) {
    const step = stepOfErrors(refused);
    if (step === null) return;
    setSteps((now) => ({ ...now, open: step }));
    setLanding({});
  }

  /** A step as it is now: its card, its line, or nothing yet. */
  function step(id: StepId, fields: ReactNode) {
    const at = STEP_IDS.indexOf(id);
    const view = stepView(steps, at);
    if (view === "hidden") return null;
    const title = t(`sections.${id}`);
    return view === "folded" ? (
      <CompletedRow
        label={title}
        value={values[id]}
        onEdit={() => reopen(at)}
      />
    ) : (
      <StepCard
        title={title}
        next={t("form.continue")}
        onNext={next}
        disabled={submitting}
      >
        {fields}
      </StepCard>
    );
  }

  /** A new coupon is saved once every step is answered. */
  const ready = coupon !== null || allAnswered(steps);

  async function handleSubmit(e: React.SyntheticEvent) {
    e.preventDefault();
    if (inFlight.current || !canSave(ui) || !ready) return;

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
      showRefused(early);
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
      showRefused(outcome.errors);
    } else if (outcome.kind === "saved") {
      setSteps({ open: null, done: STEP_IDS.length });
      notifySuccess(t(coupon ? "toasts.saved" : "toasts.created"));
      if (!coupon) router.push(COUPONS_PATH);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <MessagePageHeader
        // The code as last saved, and nothing else: the switch below says
        // whether it is on.
        title={coupon ? initial.code : t("form.newTitle")}
        actions={
          <>
            <Button
              id="coupon-cancel-button"
              variant="outline"
              onClick={requestClose}
              disabled={submitting}
            >
              {tCommon("cancel")}
            </Button>
            <Button
              id={SAVE_ID}
              type="submit"
              form={FORM_ID}
              disabled={!canSave(ui) || !ready}
            >
              {submitting ? t("form.saving") : t("form.save")}
            </Button>
          </>
        }
      />

      {/* What pressing Save answered, where Save is, when it has no field to
          sit under; one that has opens its step instead. */}
      {notice && (
        <p
          role="alert"
          className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {t(`errors.${notice}`)}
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

      {coupon && (
        // An edit never writes the state: this is the real switch, which saves
        // at once.
        <CouponStateSwitch
          couponId={coupon.id}
          // The code as last saved: after a save that changed it, the switch is
          // named for the new one (the crumb above keeps the old until the page
          // is reloaded).
          code={initial.code}
          active={state.active}
          disabled={submitting}
          onBusy={(busy) => dispatch({ type: "switching", busy })}
          onChanged={(active, updatedAt) =>
            dispatch({ type: "switched", active, updatedAt })
          }
        />
      )}

      <form
        id={FORM_ID}
        ref={formRef}
        onSubmit={handleSubmit}
        // Enter in a box never saves the form (Save, in the header, is the only
        // way): in a field it closes the step, as «Continuar» does. A select's
        // filter box has no name and only ends its search.
        onKeyDown={(e) => {
          if (enterWouldSubmit(e.key, e.target as HTMLElement)) {
            e.preventDefault();
            if ((e.target as HTMLInputElement).name) next();
          }
        }}
        noValidate
        className="flex flex-col gap-4"
      >
        {step(
          "identity",
          <>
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
          </>,
        )}

        {step(
          "discount",
          <>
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
          </>,
        )}

        {step(
          "scope",
          <>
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
          </>,
        )}

        {step(
          "limits",
          <>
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
          </>,
        )}

        {step(
          "who",
          <>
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
          </>,
        )}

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
        {!coupon && ready && (
          <ToggleRow
            checked={state.active}
            onToggle={() => change({ active: !state.active })}
            label={t("limits.active")}
            hint={t("limits.activeHint")}
            disabled={submitting}
          />
        )}
      </form>
    </div>
  );
}
