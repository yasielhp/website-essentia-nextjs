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
import {
  createPromoWindow,
  deletePromoWindow,
  setPromoWindowEnabled,
  updatePromoWindow,
} from "@/actions/promo-modal";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import { enterWouldSubmit } from "@/utils/enter-key";
import { getAccessToken } from "@/lib/client-session";
import { notifySuccess } from "@/lib/feedback";
import { makeFormat } from "@/lib/coupons/form-summary";
import { switchOutcome } from "@/lib/promo/card-status";
import { couponOptions, type CouponOption } from "@/lib/promo/coupon-options";
import { readBadDates } from "@/lib/promo/bad-dates";
import { DISCARD_RETURN_TO, discardAsk } from "@/lib/promo/discard";
import {
  canDelete,
  canSave,
  initialUi,
  reduce,
} from "@/lib/promo/form-outcome";
import {
  blockedErrors,
  DATE_INPUT_NAMES,
  formFromSetting,
  inputFromForm,
  isDirty,
  keyAddsLineBreak,
  localeToShow,
  PROMO_URL_EXAMPLES,
  type PromoFormState,
} from "@/lib/promo/form-state";
import {
  deletePromo,
  submitPromo,
  submitRequest,
} from "@/lib/promo/form-submit";
import { welcomeWindowCardHref, welcomeWindowHref } from "@/lib/promo/routes";
import { warningText } from "@/lib/promo/warning-text";
import {
  blocksShowing,
  markedIncomplete,
  warningsOf,
  type CouponsKnown,
  type PromoWarning,
} from "@/lib/promo/form-warnings";
import {
  codePointLength,
  PROMO_KINDS,
  PROMO_LIMITS,
  PROMO_LOCALES,
  type PromoField as PromoFieldName,
  type PromoKind,
  type PromoLocale,
  type PromoModal,
  type PromoTextKey,
} from "@/lib/promo/schema";
import { closeDecision } from "../../messages/whatsapp/close-decision";
import { ConfirmDialog } from "../../messages/email/confirm-dialog";
import { MessageSwitch } from "../../messages/email/message-switch";
import { MessagePageHeader } from "../../messages/email/page-parts";
import { Section } from "../../../coupons/_components/field";
import { PromoField } from "./promo-field";
import { PromoPreview } from "./promo-preview";

/**
 * The form's own address: Save is in the page's header, outside the `<form>`,
 * and submits it by this id (`<button type="submit" form=...>`). Pressing it is
 * the only way to save: Enter in a box does not submit (`enterWouldSubmit`).
 */
const PROMO_FORM_ID = "promo-form";

/** The server's notice, under the header where the buttons are. */
const PROMO_NOTICE_ID = "promo-notice";

/** «Eliminar», in the header: where the focus goes back when its question closes. */
const PROMO_DELETE_ID = "promo-delete-button";

/** The switch of the window's state, in the header. */
const PROMO_SWITCH_ID = "promo-state-switch";

/** Moves the cursor to the first field that was refused, or brings the first message into view. */
function focusFirstError(form: HTMLFormElement | null) {
  // The errors render on the next frame; look for the flagged field then.
  requestAnimationFrame(() => {
    const field = form?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (field) {
      field.focus();
      return;
    }
    // The server's notice is under the header, outside the form: brought into
    // view when no field is the one that was refused.
    (
      form?.querySelector<HTMLElement>('[role="alert"]') ??
      document.getElementById(PROMO_NOTICE_ID)
    )?.scrollIntoView({ block: "center" });
  });
}

/** The whole seconds typed, or null while the box holds something else. */
function secondsOf(text: string): number | null {
  const typed = text.trim();
  return /^\d{1,6}$/.test(typed) ? Number(typed) : null;
}

/**
 * The page of one welcome window (the modal a visitor sees on entering the
 * website), or of a new one. Sections in white cards on the left, its name
 * first (for the team only), a picture of the window on the right (under the
 * sections on a phone). CANCEL AND SAVE ARE IN THE HEADER, on the right of the
 * title (the owner's decision of 2026-11-28: they are always where the eyes
 * are, however long the form), in the header's `actions` slot, and they stay
 * there, with «Eliminar» before them for a window that exists: "Discard the
 * changes?" is a MODAL (`ConfirmDialog`), asked for Cancel with changes and for
 * a link the unsaved-changes guard stopped, never a bar that takes the
 * buttons' place, and so is "Delete this window?". The header is outside the
 * `<form>`, so the form has an id and Save is `<button type="submit" form=...>`:
 * the browser's own association, so a click submits the form; Enter in a box
 * does not.
 * The server's notice sits right under the header, above the sections, for the
 * same reason: the result of pressing Save is seen where the button is. Field
 * errors stay under their inputs. Cancel asks before throwing away what was
 * typed, and so does a link that leaves the page (`useUnsavedGuard`).
 *
 * Save CREATES the window on a new page and then moves to the new window's own
 * address (the address is replaced, so Back does not lead to a blank form
 * again), or EDITS the one the page holds, guarded by its version. Two windows
 * that are on cannot share a moment: a save refused for that marks the dates
 * and names the other window.
 *
 * All the deciding is in `app/lib/promo/` (what each field means, what is sent,
 * what each answer of the server becomes, what to warn of): this file only
 * draws it and presses the buttons.
 *
 * THE SWITCH OF A WINDOW THAT EXISTS IS IN THE HEADER AND SAVES AT ONCE (the
 * owner's decision of 2026-12-25: the list in Settings only says the state),
 * apart from what is typed: it judges the window as saved, and a refusal is
 * said under the header with the switch left where it was. A window that is not
 * saved yet, or that cannot be read, has the switch in the form, saved with it.
 */
export function PromoForm({
  windowId,
  setting,
  updatedAt,
  unreadable,
  coupons,
  onRetryCoupons,
}: {
  /** The window this page edits; null for a new one. */
  windowId: string | null;
  setting: PromoModal;
  updatedAt: string | null;
  unreadable: boolean;
  coupons: CouponsKnown;
  onRetryCoupons: () => void;
}) {
  const t = useTranslations("dashboard.settings.welcomeWindow");
  const tList = useTranslations("dashboard.coupons.list");
  const tCommon = useTranslations("dashboard.common");
  // The names a tab carries ("Español", "Spanish"): the campaigns' own words.
  const tTabs = useTranslations("dashboard.campaigns.content");
  const locale = useDashboardLocale();
  const router = useRouter();

  const [ui, dispatch] = useReducer(reduce, undefined, () =>
    initialUi(
      // A new window has no kind until she chooses one.
      windowId === null
        ? { ...formFromSetting(setting), kind: "" }
        : formFromSetting(setting),
      updatedAt,
      windowId,
    ),
  );
  const { initial, state, errors, notice, submitting } = ui;
  const [language, setLanguage] = useState<PromoLocale>("es");
  const [asking, setAsking] = useState(false);
  // Why the last press did not move the switch, in words.
  const [switchProblem, setSwitchProblem] = useState<string | null>(null);
  // Where the page goes when it is left ON PURPOSE (the banner's reload or its
  // way back to Settings, a delete that landed, a creation that landed): the
  // unsaved-changes guard has to stand down first (its `beforeunload` question
  // would otherwise stop a reload), and the move happens in an effect, after
  // the guard has let go.
  const [exit, setExit] = useState<
    { to: "reload" } | { to: "settings" } | { to: "window"; id: string } | null
  >(null);
  const [now] = useState(() => new Date());
  const inFlight = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);

  const dirty = isDirty(state, initial);
  const guard = useUnsavedGuard(dirty && !submitting && !ui.leaving);

  useEffect(() => {
    if (!exit || !ui.leaving) return;
    if (exit.to === "reload") window.location.reload();
    else if (exit.to === "settings") router.push(welcomeWindowCardHref());
    // A new window's own page, in the place of the page that made it: Back
    // does not lead to a blank form that would make another one.
    else router.replace(welcomeWindowHref(exit.id));
  }, [exit, ui.leaving, router]);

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
  // A language as a tab and a heading name it ("Español", "Spanish")...
  const localeName = (l: PromoLocale) =>
    l === "es" ? tTabs("localeEs") : tTabs("localeEn");
  // ...and as a word inside a sentence ("español", "Spanish").
  const sentenceName = (l: PromoLocale) =>
    l === "es" ? t("languageName.es") : t("languageName.en");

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
  // The window AS SAVED is on but nobody would see it now: the header's pill
  // is amber, not the green of a window that works.
  const savedBlocked =
    initial.enabled &&
    blocksShowing(warningsOf(initial, coupons, now, ui.serverWarning));
  const textOf = (warning: PromoWarning) =>
    warningText(warning, t, sentenceName);

  // Back to Settings, at the window's card (the page is a step out of it).
  const closeToSettings = () => router.push(welcomeWindowCardHref());

  // Which question is asked: Cancel's, an intercepted link's, or none.
  const asked = discardAsk({ pendingLink: guard.pending, cancelAsked: asking });

  function requestClose() {
    const decision = closeDecision({ dirty, submitting });
    if (decision === "close") closeToSettings();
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
    setSwitchProblem(null);
    dispatch({ type: "submit" });
    const outcome = await submitPromo(
      submitRequest(submitted, ui, getAccessToken(), {
        create: createPromoWindow,
        update: updatePromoWindow,
      }),
    );
    inFlight.current = false;
    dispatch({ type: "outcome", outcome, submitted, bounds });

    if (outcome.kind === "blocked" || outcome.kind === "refused") {
      setLanguage((current) => localeToShow(outcome.errors, current));
      focusFirstError(formRef.current);
    } else if (outcome.kind === "saved" && outcome.created) {
      notifySuccess(t("toasts.created"));
      setExit({ to: "window", id: outcome.id });
    } else if (outcome.kind === "saved") {
      notifySuccess(t("toasts.saved"));
    }
  }

  async function handleSwitch() {
    if (ui.windowId === null || !canDelete(ui)) return;
    const enabled = !initial.enabled;
    const name = initial.name.trim() || t("title");
    setSwitchProblem(null);
    dispatch({ type: "switchStart" });
    let reply: unknown;
    try {
      reply = await setPromoWindowEnabled(getAccessToken(), {
        id: ui.windowId,
        enabled,
      });
    } catch {
      reply = undefined;
    }
    const outcome = switchOutcome(reply);
    if (outcome.kind === "done") {
      dispatch({ type: "switched", enabled, updatedAt: outcome.updatedAt });
      notifySuccess(t(enabled ? "switch.turnedOn" : "switch.turnedOff"));
    } else {
      dispatch({ type: "switchFailed" });
      setSwitchProblem(
        t(`switchErrors.${outcome.problem}`, {
          name,
          other: outcome.clash?.name ?? "",
        }),
      );
    }
  }

  async function handleDelete() {
    if (ui.windowId === null || ui.deletion.busy) return;
    dispatch({ type: "deleteStart" });
    const outcome = await deletePromo({
      id: ui.windowId,
      token: getAccessToken(),
      remove: deletePromoWindow,
    });
    dispatch({ type: "deleteOutcome", outcome });
    if (outcome.kind === "deleted") {
      notifySuccess(t("toasts.deleted"));
      setExit({ to: "settings" });
    }
  }

  const text = state.content[language];
  const delay = secondsOf(state.delaySeconds);
  const shownCode = state.couponCode.trim() === "" ? null : state.couponCode;
  // What the chosen coupon takes off, as the list knows it (the chip of the
  // picture says it, as the window on the site does).
  const shownDiscount =
    options.find((o) => o.code === state.couponCode.trim().toUpperCase())
      ?.discount ?? null;
  const capture = state.kind === "capture";
  const textFields: {
    key: PromoTextKey;
    /** The words of the label and the help, when they are not the key's own. */
    words?: string;
    multiline?: boolean;
    required?: boolean;
    /** An address, not words: no capitals, no spell check, the address keyboard. */
    address?: boolean;
  }[] = capture
    ? // The composition of a window that asks for an address, in the order the
      // visitor reads it. It has no address of its own: it leads nowhere.
      [
        { key: "topLine" },
        { key: "eyebrow" },
        { key: "title", required: true },
        { key: "body", multiline: true },
        { key: "button", words: "buttonCapture", required: true },
        { key: "fineprint", multiline: true },
      ]
    : [
        { key: "eyebrow" },
        { key: "title", required: true },
        { key: "body", multiline: true },
        { key: "button", required: true },
        // Where the button leads, under the button's own text (optional).
        // Not asked until the window is known to have a button that leads.
        ...(state.kind === "button"
          ? [{ key: "url" as const, address: true }]
          : []),
      ];

  // The page of a window that exists is titled with its name as saved (what the
  // list in Settings calls it); a new one says it is new.
  const title =
    ui.windowId === null
      ? t("form.newTitle")
      : initial.name.trim() || t("title");

  // Until a save lands: after it, what is saved is a window that reads.
  const stillUnreadable = unreadable && ui.expectedAt === updatedAt;
  // The switch saves at once only for a window that is saved and can be read.
  const switchInHeader = windowId !== null && !stillUnreadable;

  return (
    <div className="flex flex-col gap-6">
      <MessagePageHeader
        title={title}
        status={
          // On and off are the switch's to say; only what it cannot say is
          // said here: a window that is on and that nobody sees.
          ui.windowId !== null && savedBlocked
            ? { text: t("form.statusBlocked"), tone: "warning" }
            : null
        }
        actions={
          <>
            {switchInHeader && (
              <span className="flex items-center gap-2">
                <span aria-hidden="true" className="text-petroleum-500 text-sm">
                  {t(initial.enabled ? "switch.on" : "switch.off")}
                </span>
                <MessageSwitch
                  id={PROMO_SWITCH_ID}
                  label={t("switch.label", { name: title })}
                  checked={initial.enabled}
                  busy={!canDelete(ui)}
                  onToggle={() => void handleSwitch()}
                />
              </span>
            )}
            {windowId !== null && (
              <Button
                id={PROMO_DELETE_ID}
                variant="outline-danger"
                onClick={() => dispatch({ type: "deleteAsk" })}
                disabled={!canDelete(ui)}
              >
                {t("delete.button")}
              </Button>
            )}
            <Button
              id="promo-cancel-button"
              variant="ghost"
              onClick={requestClose}
              disabled={submitting}
            >
              {tCommon("cancel")}
            </Button>
            {/* Outside the form, so it names it: the same submit. */}
            <Button type="submit" form={PROMO_FORM_ID} disabled={!canSave(ui)}>
              {submitting ? t("form.saving") : t("form.save")}
            </Button>
          </>
        }
      />
      <p className="text-petroleum-400 -mt-3 max-w-2xl text-sm">{t("intro")}</p>

      {switchProblem && (
        <p
          role="alert"
          className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {switchProblem}
        </p>
      )}
      {notice && (
        <p
          id={PROMO_NOTICE_ID}
          role="alert"
          className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {notice === "overlaps" && ui.clash
            ? t("errors.overlapsWith", { name: ui.clash.name })
            : t(`errors.${notice}`)}
        </p>
      )}
      {/* Some fields were refused: they are marked in red below, and the first
          one has the focus. Said here, where Save is. */}
      {!notice && Object.keys(errors).length > 0 && (
        <p
          role="alert"
          className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {t("errors.fieldsToFix")}
        </p>
      )}

      {/* "Discard your changes?", ONE modal for both ways of asking it: Cancel
          with changes, and a link that leaves the page (`discardAsk`). It
          exists only while it is asked. */}
      {asked !== "none" && (
        <ConfirmDialog
          title={t("form.discardTitle")}
          body={t("form.discardBody")}
          yesLabel={t("form.discardYes")}
          workingLabel={t("form.discardYes")}
          noLabel={t("form.discardKeep")}
          returnTo={DISCARD_RETURN_TO[asked]}
          busy={false}
          onCancel={() => {
            guard.stay();
            setAsking(false);
          }}
          onConfirm={asked === "link" ? guard.leave : closeToSettings}
        />
      )}

      {/* "Delete this window?", only while it is asked. It says which window,
          that a window that is on stops showing, and that it cannot be undone;
          a failure stays inside, with the button ready to try again. */}
      {ui.deletion.asked && (
        <ConfirmDialog
          title={t("delete.title")}
          body={t("delete.body", { name: initial.name.trim() || t("title") })}
          note={initial.enabled ? t("delete.noteOn") : undefined}
          error={
            ui.deletion.problem
              ? t(`delete.errors.${ui.deletion.problem}`)
              : null
          }
          yesLabel={t("delete.yes")}
          workingLabel={t("delete.working")}
          noLabel={t("delete.no")}
          returnTo={PROMO_DELETE_ID}
          busy={ui.deletion.busy}
          onCancel={() => dispatch({ type: "deleteCancel" })}
          onConfirm={() => void handleDelete()}
        />
      )}

      {ui.banner && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-yellow-50 px-4 py-3"
        >
          <p className="text-sm text-yellow-800">
            {t(
              ui.banner === "stale"
                ? "errors.stale"
                : ui.createMaybe
                  ? "errors.createTimeout"
                  : "errors.timeout",
            )}
          </p>
          <Button
            variant="outline"
            onClick={() => {
              dispatch({ type: "leave" });
              // A creation that got no answer is checked in the list, never
              // by reloading a blank form that would make another one.
              setExit({ to: ui.createMaybe ? "settings" : "reload" });
            }}
          >
            {t(ui.createMaybe ? "form.backToSettings" : "form.reload")}
          </Button>
        </div>
      )}

      {stillUnreadable && (
        <p
          role="status"
          className="rounded-xl bg-yellow-50 px-4 py-3 text-sm text-yellow-800"
        >
          {t("unreadable")}
        </p>
      )}

      <form
        id={PROMO_FORM_ID}
        ref={formRef}
        onSubmit={handleSubmit}
        // Enter in a box never saves the form: Save is in the header and is
        // the only way. (The body's own textarea has its own rule for Enter.)
        onKeyDown={(e) => {
          if (enterWouldSubmit(e.key, e.target as HTMLElement)) {
            e.preventDefault();
          }
        }}
        noValidate
        className="flex flex-col gap-6"
      >
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
          <div className="flex flex-col gap-6">
            {/* The window's name, for the team: first, because it is how the
                list in Settings tells the windows apart. Needed to save (the
                only field that is), so it is marked required for real. */}
            <Section title={t("sections.name")}>
              <PromoField
                id="promo-name"
                label={t("name.label")}
                help={t("name.help")}
                error={errors.name}
                required
                counter={{
                  used: codePointLength(state.name.trim()),
                  max: PROMO_LIMITS.name,
                }}
              >
                <input
                  id="promo-name"
                  name="name"
                  type="text"
                  value={state.name}
                  onChange={(e) => change({ name: e.target.value }, ["name"])}
                  disabled={submitting}
                  autoComplete="off"
                  aria-required="true"
                  className={INPUT_CLASS}
                />
              </PromoField>
            </Section>

            <Section
              title={t("sections.kind")}
              description={t("kind.description")}
            >
              <PromoField
                id="promo-kind"
                label={t("kind.label")}
                help={
                  state.kind === ""
                    ? undefined
                    : t(capture ? "kind.captureHelp" : "kind.buttonHelp")
                }
                error={errors["content.kind"]}
              >
                <select
                  id="promo-kind"
                  name="content.kind"
                  value={state.kind}
                  onChange={(e) =>
                    change({ kind: e.target.value as PromoKind }, [
                      "content.kind",
                      "couponCode",
                    ])
                  }
                  disabled={submitting}
                  className={SELECT_CLASS}
                >
                  <option value="" disabled>
                    {tCommon("selectOption")}
                  </option>
                  {PROMO_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {t(`kind.${kind}`)}
                    </option>
                  ))}
                </select>
              </PromoField>
            </Section>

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
                    {textOf(warning)}
                  </p>
                ))}
              </div>
            )}

            <Section
              title={t("sections.when")}
              description={t("when.description")}
            >
              {!switchInHeader && (
                <ToggleRow
                  checked={state.enabled}
                  onToggle={() =>
                    change({ enabled: !state.enabled }, ["enabled"])
                  }
                  label={t("enabled.label")}
                  hint={t("enabled.hint")}
                  disabled={submitting}
                />
              )}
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
              {/* Each of these says what the button does: not before the kind. */}
              {state.kind !== "" && (
                <p className="text-petroleum-400 text-xs">
                  {t(
                    capture
                      ? "coupon.captureHelp"
                      : state.couponCode === ""
                        ? "coupon.noneHelp"
                        : "coupon.conditionsHelp",
                  )}
                </p>
              )}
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
              {textFields.map(
                ({ key, words, multiline, required, address }) => {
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
                      label={t(`text.${words ?? key}.label`)}
                      help={t(`text.${words ?? key}.help`)}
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
                      ) : address ? (
                        <input
                          {...props}
                          type="text"
                          inputMode="url"
                          autoCapitalize="none"
                          spellCheck={false}
                          placeholder={PROMO_URL_EXAMPLES[language]}
                          className={INPUT_CLASS}
                        />
                      ) : (
                        <input {...props} type="text" className={INPUT_CLASS} />
                      )}
                    </PromoField>
                  );
                },
              )}
            </Section>
          </div>

          <aside className="flex flex-col gap-3 lg:sticky lg:top-6">
            <p className="text-petroleum-500 text-xs font-medium">
              {t("preview.heading")} · {localeName(language)}
            </p>
            {/* The two kinds are drawn differently: none until one is chosen. */}
            {state.kind === "" ? (
              <p className="bg-sand-100 text-petroleum-400 rounded-2xl p-5 text-sm">
                {t("preview.chooseKind")}
              </p>
            ) : (
              <PromoPreview
                text={text}
                kind={state.kind}
                code={shownCode}
                discount={shownDiscount}
                language={language}
              />
            )}
            <p className="text-petroleum-400 text-xs">
              {t("preview.note")}
              {delay !== null && <> {t("preview.delay", { seconds: delay })}</>}
            </p>
          </aside>
        </div>
      </form>
    </div>
  );
}
