"use client";

import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { LocaleTabs } from "@/components/dashboard/locale-tabs";
import { ToggleRow } from "@/components/dashboard/toggle-row";
import {
  INPUT_CLASS,
  SELECT_CLASS,
  TEXTAREA_CLASS,
} from "@/constants/form-styles";
import { savePromoModal } from "@/actions/promo-modal";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { useDialogFocus } from "@/hooks/use-dialog-focus";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import { getAccessToken } from "@/lib/client-session";
import { notifySuccess } from "@/lib/feedback";
import { COUPONS_PATH } from "@/lib/coupons/routes";
import { makeFormat } from "@/lib/coupons/form-summary";
import { couponOptions, type CouponOption } from "@/lib/promo/coupon-options";
import { readBadDates } from "@/lib/promo/bad-dates";
import { canSave, initialUi, reduce } from "@/lib/promo/form-outcome";
import {
  blockedErrors,
  DATE_INPUT_NAMES,
  formFromSetting,
  inputFromForm,
  isDirty,
  keyAddsLineBreak,
  localeToShow,
  type PromoFormState,
} from "@/lib/promo/form-state";
import { submitPromo, submitRequest } from "@/lib/promo/form-submit";
import {
  markedIncomplete,
  warningsOf,
  type CouponsKnown,
  type PromoWarning,
} from "@/lib/promo/form-warnings";
import {
  codePointLength,
  PROMO_LIMITS,
  PROMO_LOCALES,
  type PromoField as PromoFieldName,
  type PromoLocale,
  type PromoModal,
  type PromoTextKey,
} from "@/lib/promo/schema";
import { closeDecision } from "../../../settings/messages/whatsapp/close-decision";
import {
  MessagePageHeader,
  UnsavedBar,
} from "../../../settings/messages/email/page-parts";
import { Section } from "../../_components/field";
import { PromoField } from "./promo-field";
import { PromoPreview } from "./promo-preview";

/** "Discard the changes?" in the footer; focus goes to keeping and back to Cancel. */
function DiscardBar({
  onKeep,
  onDiscard,
}: {
  onKeep: () => void;
  onDiscard: () => void;
}) {
  const t = useTranslations("dashboard.coupons.popup.form");
  const ref = useRef<HTMLDivElement>(null);
  useDialogFocus(ref, () => document.getElementById("promo-cancel-button"));
  return (
    <div
      ref={ref}
      role="alertdialog"
      aria-label={t("discardConfirm")}
      className="flex w-full flex-wrap items-center justify-between gap-3"
    >
      <p className="text-petroleum-700 text-sm font-medium">
        {t("discardConfirm")}
      </p>
      <div className="flex gap-2">
        <Button variant="outline" onClick={onKeep}>
          {t("discardKeep")}
        </Button>
        <Button variant="danger" onClick={onDiscard}>
          {t("discardYes")}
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

/** The whole seconds typed, or null while the box holds something else. */
function secondsOf(text: string): number | null {
  const typed = text.trim();
  return /^\d{1,6}$/.test(typed) ? Number(typed) : null;
}

/**
 * The page of the promotional window: the modal a visitor sees on entering the
 * website. Sections in white cards on the left, a picture of the window on the
 * right (under the sections on a phone), Cancel and Save at the end. Cancel
 * asks before throwing away what was typed, and so does a link that leaves the
 * page (`useUnsavedGuard`).
 *
 * All the deciding is in `app/lib/promo/` (what each field means, what is sent,
 * what each answer of the server becomes, what to warn of): this file only
 * draws it and presses the buttons. The switch saves with the form (unlike a
 * coupon's, which saves at once): one setting, one Save.
 */
export function PromoForm({
  setting,
  updatedAt,
  unreadable,
  coupons,
  onRetryCoupons,
}: {
  setting: PromoModal;
  updatedAt: string | null;
  unreadable: boolean;
  coupons: CouponsKnown;
  onRetryCoupons: () => void;
}) {
  const t = useTranslations("dashboard.coupons.popup");
  const tList = useTranslations("dashboard.coupons.list");
  const tCommon = useTranslations("dashboard.common");
  const locale = useDashboardLocale();
  const router = useRouter();

  const [ui, dispatch] = useReducer(reduce, undefined, () =>
    initialUi(formFromSetting(setting), updatedAt),
  );
  const { initial, state, errors, notice, submitting } = ui;
  const [language, setLanguage] = useState<PromoLocale>("es");
  const [asking, setAsking] = useState(false);
  // The reload button leaves ON PURPOSE: the unsaved-changes guard has to stand
  // down first (its `beforeunload` question would otherwise stop it), and the
  // reload happens in an effect, after the guard has let go.
  const [reloadAsked, setReloadAsked] = useState(false);
  const [now] = useState(() => new Date());
  const inFlight = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);

  const dirty = isDirty(state, initial);
  const guard = useUnsavedGuard(dirty && !submitting && !ui.leaving);

  useEffect(() => {
    if (reloadAsked && ui.leaving) window.location.reload();
  }, [reloadAsked, ui.leaving]);

  function change(
    patch: Partial<PromoFormState>,
    clears: PromoFieldName[] = [],
  ) {
    dispatch({ type: "edit", patch, clears });
  }

  function setText(locale: PromoLocale, key: PromoTextKey, value: string) {
    change(
      {
        content: {
          ...state.content,
          [locale]: { ...state.content[locale], [key]: value },
        },
      },
      [`content.${locale}.${key}`],
    );
  }

  const format = useMemo(() => makeFormat(locale), [locale]);
  const localeName = (l: PromoLocale) =>
    l === "es" ? tCommon("spanish") : tCommon("english");

  const options = couponOptions(coupons, state.couponCode, now);
  const optionLabel = (option: CouponOption) => {
    const parts: string[] = [option.code];
    if (option.discount) {
      parts.push(
        option.discount.kind === "percent"
          ? tList("percent", { value: option.discount.value })
          : format.money(option.discount.cents),
      );
    }
    const label = parts.join(" · ");
    if (option.warning) {
      return `${label} (${t(`coupon.state.${option.warning}`)})`;
    }
    if (!option.listed) {
      return `${label} (${t(
        coupons.status === "ready"
          ? "coupon.state.unknown"
          : "coupon.state.unchecked",
      )})`;
    }
    return label;
  };

  const warnings = warningsOf(state, coupons, now, ui.serverWarning);
  const warningText = (warning: PromoWarning): string => {
    switch (warning.kind) {
      case "couponUnknown":
        return t("warnings.couponUnknown", { code: warning.code });
      case "couponProblem":
        return t(`warnings.coupon.${warning.reason}`, { code: warning.code });
      case "languageIncomplete":
        return t("warnings.languageIncomplete", {
          languages: warning.locales.map(localeName).join(", "),
        });
      case "nothingToShow":
        return t("warnings.nothingToShow");
      case "noCoupon":
        return t("warnings.noCoupon");
      case "notStarted":
        return t("warnings.notStarted");
      case "ended":
        return t("warnings.ended");
    }
  };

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
      startsAt: built.ok ? (built.input.startsAt ?? null) : null,
      endsAt: built.ok ? (built.input.endsAt ?? null) : null,
    };
    if (early) {
      dispatch({
        type: "outcome",
        outcome: { kind: "blocked", errors: early },
        submitted,
        bounds,
      });
      // Only one language's fields are drawn: show the one that has the error.
      setLanguage((current) => localeToShow(early, current));
      focusFirstError(formRef.current);
      return;
    }

    inFlight.current = true;
    dispatch({ type: "submit" });
    const outcome = await submitPromo(
      submitRequest(submitted, ui.expectedAt, getAccessToken(), savePromoModal),
    );
    inFlight.current = false;
    dispatch({ type: "outcome", outcome, submitted, bounds });

    if (outcome.kind === "blocked" || outcome.kind === "refused") {
      setLanguage((current) => localeToShow(outcome.errors, current));
      focusFirstError(formRef.current);
    } else if (outcome.kind === "saved") {
      notifySuccess(t("toasts.saved"));
    }
  }

  const text = state.content[language];
  const delay = secondsOf(state.delaySeconds);
  const shownCode = state.couponCode.trim() === "" ? null : state.couponCode;
  const textFields: {
    key: PromoTextKey;
    multiline?: boolean;
    required?: boolean;
  }[] = [
    { key: "eyebrow" },
    { key: "title", required: true },
    { key: "body", multiline: true },
    { key: "button", required: true },
  ];

  return (
    <div className="flex flex-col gap-6">
      <MessagePageHeader
        title={t("title")}
        status={
          initial.enabled
            ? { text: t("form.statusOn"), tone: "custom" }
            : { text: t("form.statusOff"), tone: "default" }
        }
      />
      <p className="text-petroleum-400 -mt-3 max-w-2xl text-sm">{t("intro")}</p>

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
              dispatch({ type: "leave" });
              setReloadAsked(true);
            }}
          >
            {t("form.reload")}
          </Button>
        </div>
      )}

      {/* Until a save lands: after it, what is saved is a window that reads. */}
      {unreadable && ui.expectedAt === updatedAt && (
        <p
          role="status"
          className="rounded-xl bg-yellow-50 px-4 py-3 text-sm text-yellow-800"
        >
          {t("unreadable")}
        </p>
      )}

      <form
        ref={formRef}
        onSubmit={handleSubmit}
        noValidate
        className="flex flex-col gap-6"
      >
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
          <div className="flex flex-col gap-6">
            {warnings.length > 0 && (
              // A plain group, not a live region: the warnings change as the
              // fields are typed in, and a live region would read each one
              // out on every keystroke.
              <div
                role="group"
                aria-label={t("warnings.heading")}
                className="flex flex-col gap-2"
              >
                {warnings.map((warning) => (
                  <p
                    key={`${warning.kind}-${"reason" in warning ? warning.reason : ""}`}
                    className="rounded-xl bg-yellow-50 px-4 py-3 text-xs text-yellow-800"
                  >
                    {warningText(warning)}
                  </p>
                ))}
              </div>
            )}

            <Section
              title={t("sections.when")}
              description={t("when.description")}
            >
              <ToggleRow
                checked={state.enabled}
                onToggle={() => change({ enabled: !state.enabled })}
                label={t("enabled.label")}
                hint={t("enabled.hint")}
                disabled={submitting}
              />
              <div className="grid gap-4 sm:grid-cols-3">
                <PromoField
                  id="promo-delay"
                  label={t("delay.label")}
                  help={t("delay.help")}
                  error={errors.delaySeconds}
                >
                  <input
                    id="promo-delay"
                    name="delaySeconds"
                    type="text"
                    inputMode="numeric"
                    value={state.delaySeconds}
                    onChange={(e) =>
                      change({ delaySeconds: e.target.value }, ["delaySeconds"])
                    }
                    disabled={submitting}
                    autoComplete="off"
                    className={INPUT_CLASS}
                  />
                </PromoField>
                <PromoField
                  id="promo-starts-on"
                  label={t("dates.startsOn")}
                  error={errors.startsAt}
                >
                  <input
                    id="promo-starts-on"
                    name={DATE_INPUT_NAMES.startsOn}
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
                </PromoField>
                <PromoField
                  id="promo-ends-on"
                  label={t("dates.endsOn")}
                  error={errors.endsAt}
                >
                  <input
                    id="promo-ends-on"
                    name={DATE_INPUT_NAMES.endsOn}
                    type="date"
                    value={state.endsOn}
                    onChange={(e) =>
                      change({ endsOn: e.target.value }, ["startsAt", "endsAt"])
                    }
                    disabled={submitting}
                    className={INPUT_CLASS}
                  />
                </PromoField>
              </div>
              <p className="text-petroleum-400 text-xs">{t("dates.help")}</p>
            </Section>

            <Section
              title={t("sections.coupon")}
              description={t("coupon.description")}
            >
              <PromoField
                id="promo-coupon"
                label={t("coupon.label")}
                help={t("coupon.help")}
                error={errors.couponCode}
              >
                <select
                  id="promo-coupon"
                  name="couponCode"
                  value={state.couponCode}
                  onChange={(e) =>
                    change({ couponCode: e.target.value }, ["couponCode"])
                  }
                  disabled={submitting}
                  className={SELECT_CLASS}
                >
                  <option value="">{t("coupon.none")}</option>
                  {options.map((option) => (
                    <option key={option.code} value={option.code}>
                      {optionLabel(option)}
                    </option>
                  ))}
                </select>
              </PromoField>
              {coupons.status === "loading" && (
                <p role="status" className="text-petroleum-400 text-xs">
                  {t("coupon.loading")}
                </p>
              )}
              {coupons.status === "failed" && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-yellow-50 px-4 py-3"
                >
                  <p className="text-xs text-yellow-800">
                    {t("coupon.failed")}
                  </p>
                  <Button variant="outline" size="sm" onClick={onRetryCoupons}>
                    {t("coupon.retry")}
                  </Button>
                </div>
              )}
              <p className="text-petroleum-400 text-xs">
                {t(
                  state.couponCode === ""
                    ? "coupon.noneHelp"
                    : "coupon.conditionsHelp",
                )}
              </p>
            </Section>

            <Section
              title={t("sections.text")}
              description={t("text.description")}
            >
              <div className="flex flex-col gap-2">
                <LocaleTabs
                  id="promo-text-language"
                  label={t("text.language")}
                  locales={PROMO_LOCALES}
                  active={language}
                  onChange={setLanguage}
                  nameOf={localeName}
                  incomplete={markedIncomplete(state)}
                  incompleteText={t("text.incomplete")}
                  disabled={submitting}
                />
                <p className="text-petroleum-400 text-xs">
                  {t("text.languageHint")}
                </p>
              </div>
              {textFields.map(({ key, multiline, required }) => {
                const id = `promo-${language}-${key}`;
                const field: PromoFieldName = `content.${language}.${key}`;
                const props = {
                  id,
                  name: field,
                  value: text[key],
                  onChange: (
                    e: React.ChangeEvent<
                      HTMLInputElement | HTMLTextAreaElement
                    >,
                  ) => setText(language, key, e.target.value),
                  disabled: submitting,
                  autoComplete: "off",
                };
                return (
                  <PromoField
                    key={id}
                    id={id}
                    label={t(`text.${key}.label`)}
                    help={t(`text.${key}.help`)}
                    error={errors[field]}
                    required={required}
                    counter={{
                      used: codePointLength(text[key].trim()),
                      max: PROMO_LIMITS[key],
                    }}
                  >
                    {multiline ? (
                      <textarea
                        {...props}
                        rows={4}
                        // One paragraph: Enter does not add a line break (a
                        // pasted one is refused on save, by its field).
                        onKeyDown={(e) => {
                          if (
                            keyAddsLineBreak({
                              key: e.key,
                              composing: e.nativeEvent.isComposing,
                            })
                          ) {
                            e.preventDefault();
                          }
                        }}
                        className={TEXTAREA_CLASS}
                      />
                    ) : (
                      <input {...props} type="text" className={INPUT_CLASS} />
                    )}
                  </PromoField>
                );
              })}
            </Section>
          </div>

          <aside className="flex flex-col gap-3 lg:sticky lg:top-6">
            <p className="text-petroleum-500 text-xs font-medium">
              {t("preview.heading")} · {localeName(language)}
            </p>
            <PromoPreview text={text} code={shownCode} />
            <p className="text-petroleum-400 text-xs">
              {t("preview.note")}
              {delay !== null && <> {t("preview.delay", { seconds: delay })}</>}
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
                id="promo-cancel-button"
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
