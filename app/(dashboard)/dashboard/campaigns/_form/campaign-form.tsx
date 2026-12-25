"use client";

import { useReducer, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { getAccessToken } from "@/lib/client-session";
import { notifySuccess } from "@/lib/feedback";
import {
  requiredLocales,
  validateCampaign,
  validateCampaignDraft,
} from "@/lib/schemas";
import { incompleteError } from "@/lib/campaigns/languages";
import { whatsappBlocks } from "@/lib/campaigns/whatsapp-content";
import { Button } from "@/components/ui/button";
import {
  activateCampaign,
  isCampaignNameTaken,
  saveCampaign,
  scheduleCampaign,
  sendCampaignNow,
  sendTestCampaign,
  sendTestWhatsAppCampaign,
} from "@/actions/campaigns";
import type {
  CampaignChannel,
  CampaignKind,
  CampaignRow,
} from "@/types/campaign";
import { CompletedRow } from "../../bookings/new/completed-row";
import { triggerEventKey } from "@/lib/campaigns/whatsapp-form";
import { useSendNoticeToast } from "../send-notice-toast";
import { TypeStep } from "./type-step";
import { NameStep } from "./name-step";
import { AudienceStep } from "./audience-step";
import { ContentStep } from "./content-step";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { serviceLabelIn } from "./service-options";
import { audienceRowOf } from "@/lib/campaigns/appointment-form";
import { useAppointmentTrigger } from "../kind-line";
import { TriggerStep, hasTriggerStep } from "./trigger-step";
import { TemplateStep } from "./template-step";
import { ReviewStep } from "./review-step";
import { WhatsAppStep } from "./whatsapp-step";
import { useAudienceReach } from "./use-audience-reach";
import { useWhatsAppTemplates } from "./use-whatsapp-templates";
import {
  STEP_OF,
  contentOf,
  firstErroredLocale,
  formReducer,
  formStateForStart,
  initialFormState,
  missingChoice,
  nextStep,
  type FormAction,
  type FormState,
  type PickedContact,
  type Step,
} from "./form-state";
import {
  contentVerdict,
  refusalText as sayRefusal,
  serverErrorFocus,
  testRequest,
} from "./form-actions";

/**
 * One form, the way the booking form works: each step is a card, a finished
 * step folds into one line with "change", and the next card appears beneath
 * it. There is no step bar and no next/back pair — choosing is advancing.
 *
 * `state.step` is the furthest step reached; `editing` is a finished step
 * reopened by "change", which hides everything after it until it is done again.
 *
 * Every exit — test, draft, schedule, send — saves first, so the server
 * always acts on what the admin is looking at, and a test email cannot go out
 * for a draft that was never stored.
 */
export function CampaignForm({
  initial,
  start,
}: {
  /** A type chosen by the link that opened the form (checked by the caller). */
  start?: { channel: CampaignChannel; kind: CampaignKind };
  /** The campaign being edited, with the names behind its manual picks. */
  initial?: {
    campaign: CampaignRow;
    picked: PickedContact[];
    segmentName: string | null;
  };
}) {
  const t = useTranslations("dashboard.campaigns");
  const dashboardLocale = useDashboardLocale();
  const appointmentTrigger = useAppointmentTrigger();
  const tToasts = useTranslations("dashboard.toasts");
  const tCommon = useTranslations("dashboard.common");
  const { push } = useRouter();
  const notifySend = useSendNoticeToast();
  const [state, dispatch] = useReducer(
    formReducer,
    initial,
    (init): FormState =>
      init
        ? formReducer(initialFormState, {
            type: "LOAD",
            campaign: init.campaign,
            picked: init.picked,
            segmentName: init.segmentName,
          })
        : start
          ? formStateForStart(start)
          : initialFormState,
  );
  const [editing, setEditing] = useState<Step | null>(null);
  const whatsapp = state.channel === "whatsapp";
  // One read of the account's templates serves the step that picks one and
  // the review that shows it.
  const [templatesKey, setTemplatesKey] = useState(0);
  // What the starting-point step picked (a template's name, the blank page, a
  // previous campaign), for its folded summary. Not part of the campaign.
  const [startName, setStartName] = useState<string | null>(null);
  const templates = useWhatsAppTemplates(whatsapp, templatesKey);
  const audienceCount = useAudienceReach(state, dispatch);

  const errorText = (code: string) =>
    t.has(`errors.${code}`) ? t(`errors.${code}`) : t("errors.generic");
  /** A refusal in words; a template that cannot go out says in which language. */
  const refusalText = (failure: { error: string; locale?: unknown }) =>
    sayRefusal(t, failure);

  /** Marks `step` done and opens the next one the kind actually has. */
  function complete(step: Step) {
    setEditing(null);
    const next = nextStep(step, state.channel, hasTriggerStep(state.kind));
    if (state.step <= step) dispatch({ type: "GO", step: next });
  }

  /** Sends the admin back to the step that owns an error. */
  function reopen(step: Step) {
    setEditing(step);
  }

  /**
   * Validates locally and, when clean, persists. Returns the id or null.
   *
   * A draft is held to draft rules — a name and nothing malformed — so
   * "save draft" means what it says. Everything that leaves the building
   * (test, schedule, send) is held to the full rules.
   */
  async function persist(
    mode: "draft" | "full" = "full",
  ): Promise<string | null> {
    // Nothing is stored on a choice nobody made.
    const missing = missingChoice(state, mode);
    if (missing) {
      dispatch({ type: "SET_ERRORS", errors: { [missing]: "selectRequired" } });
      reopen(missing === "channel" ? STEP_OF.kind : STEP_OF[missing]);
      toast.error(errorText(`no_${missing}`));
      return null;
    }
    const validate =
      mode === "draft" ? validateCampaignDraft : validateCampaign;
    const check = validate({
      name: state.name,
      channel: state.channel,
      kind: state.kind,
      trigger: state.trigger,
      audience: state.audience,
      content: contentOf(state),
    });
    if (!check.ok) {
      dispatch({ type: "SET_ERRORS", errors: check.errors });
      const locale = firstErroredLocale(check.errors, state.activeLocale);
      if (locale) {
        dispatch({ type: "SET_LOCALE", locale });
        reopen(STEP_OF.content);
      } else if (
        Object.keys(check.errors).some((k) => k.startsWith("content.whatsapp"))
      ) {
        reopen(STEP_OF.content);
      } else if (
        Object.keys(check.errors).some((k) => k.startsWith("audience"))
      ) {
        reopen(STEP_OF.audience);
      } else if (check.errors.name) {
        reopen(STEP_OF.name);
      }
      // Says which version is missing when that is what is wrong.
      toast.error(errorText(incompleteError(check.errors)));
      return null;
    }

    dispatch({ type: "SUBMIT_START" });
    let result: Awaited<ReturnType<typeof saveCampaign>>;
    try {
      result = await saveCampaign(
        getAccessToken(),
        {
          id: state.id,
          segmentId: state.segmentId,
          channel: state.channel,
          kind: state.kind,
          trigger: state.trigger,
          name: state.name,
          audience: state.audience,
          content: contentOf(state),
        },
        { draft: mode === "draft" },
      );
    } catch {
      dispatch({ type: "SUBMIT_ERROR", message: errorText("generic") });
      return null;
    }
    if (!result.ok) {
      if (result.fieldErrors) {
        dispatch({ type: "SET_ERRORS", errors: result.fieldErrors });
        // The error may be on the version that is not on screen: bring it.
        // A template that cannot go out is fixed in the template step.
        // A name another campaign already has is shown in the name step.
        const focus = serverErrorFocus(result.fieldErrors, state.activeLocale);
        if (focus.locale)
          dispatch({ type: "SET_LOCALE", locale: focus.locale });
        if (focus.reopenName) reopen(STEP_OF.name);
        else if (focus.reopenContent) reopen(STEP_OF.content);
      }
      dispatch({ type: "SUBMIT_ERROR", message: errorText(result.error) });
      return null;
    }
    // A new campaign is stored now: the next exit (the send after a test,
    // the retry after a refused send) updates it instead of inserting it again.
    if (!state.id) dispatch({ type: "SAVED", id: result.id });
    dispatch({ type: "SUBMIT_END" });
    return result.id;
  }

  async function handleTest() {
    const id = await persist();
    if (!id) return;
    if (whatsapp) return handleWhatsAppTest();
    const request = testRequest(state);
    if (request.channel !== "email") return;
    try {
      // The version on screen, and only that one.
      const result = await sendTestCampaign(
        getAccessToken(),
        request.content,
        request.locale,
      );
      if (result.ok) {
        notifySuccess(tToasts("campaignTestSent", { email: result.to }));
      } else {
        toast.error(errorText(result.error));
      }
    } catch {
      toast.error(errorText("generic"));
    }
  }

  /** The test of a WhatsApp campaign: the template, to the admin's own phone. */
  async function handleWhatsAppTest() {
    const request = testRequest(state);
    if (request.channel !== "whatsapp") return;
    try {
      // The template of the language on screen, and only that one.
      const result = await sendTestWhatsAppCampaign(
        getAccessToken(),
        request.content,
        request.audience,
        request.locale,
      );
      if (result.ok) {
        notifySuccess(tToasts("campaignTestSentPhone", { phone: result.to }));
        return;
      }
      const issueKey = `form.whatsapp.issue.${result.detail}`;
      const description =
        result.error === "meta"
          ? result.detail
          : result.error === "template_unavailable" && t.has(issueKey)
            ? t(issueKey)
            : undefined;
      toast.error(errorText(result.error), description ? { description } : {});
    } catch {
      toast.error(errorText("generic"));
    }
  }

  async function handleSaveDraft() {
    const id = await persist("draft");
    if (!id) return;
    notifySuccess(tToasts("campaignSaved"));
    push("/dashboard/campaigns");
  }

  async function handleSchedule(iso: string) {
    const id = await persist();
    if (!id) return;
    const result = await scheduleCampaign(getAccessToken(), id, iso).catch(
      () => ({ ok: false as const, error: "generic" }),
    );
    if (!result.ok) {
      dispatch({ type: "SUBMIT_ERROR", message: refusalText(result) });
      return;
    }
    notifySuccess(tToasts("campaignScheduled"));
    push("/dashboard/campaigns");
  }

  async function handleActivate() {
    const id = await persist();
    if (!id) return;
    const result = await activateCampaign(getAccessToken(), id).catch(() => ({
      ok: false as const,
      error: "generic",
    }));
    if (!result.ok) {
      dispatch({ type: "SUBMIT_ERROR", message: refusalText(result) });
      return;
    }
    notifySuccess(tToasts("campaignActivated"));
    push(`/dashboard/campaigns/${id}`);
  }

  async function handleSendNow() {
    const id = await persist();
    if (!id) return;
    const result = await sendCampaignNow(getAccessToken(), id).catch(() => ({
      ok: false as const,
      error: "generic",
    }));
    if (!result.ok) {
      dispatch({ type: "SUBMIT_ERROR", message: refusalText(result) });
      return;
    }
    // A WhatsApp send can stop early; the toast says what actually happened.
    notifySend(result, "campaignSent");
    push(`/dashboard/campaigns/${id}`);
  }

  async function confirmName() {
    if (state.name.trim() === "") {
      dispatch({ type: "SET_ERRORS", errors: { name: "nameRequired" } });
      return;
    }
    dispatch({ type: "SUBMIT_START" });
    const taken = await isCampaignNameTaken(
      getAccessToken(),
      state.name,
      state.id,
    ).catch(() => false);
    dispatch({ type: "SUBMIT_END" });
    if (taken) {
      dispatch({ type: "SET_ERRORS", errors: { name: "nameTaken" } });
      return;
    }
    complete(STEP_OF.name);
  }

  function confirmAudience() {
    if (!state.chosen.audience || !state.reach) return;
    // An appointment notice may start with nobody: it notifies the
    // appointments of whoever switches the notices on later.
    if (state.reach.count === 0 && state.kind !== "appointment") return;
    complete(STEP_OF.audience);
  }

  /**
   * `written` is what the email editor had not handed over yet: the content
   * step writes it to the form and passes it here, because this render's
   * `state` was read before it. It is judged with it, so the language is
   * never switched (nor the step closed) on the form of a beat ago.
   */
  function confirmContent(written?: FormAction | null) {
    const verdict = contentVerdict(
      written ? formReducer(state, written) : state,
    );
    if (verdict.errors)
      dispatch({ type: "SET_ERRORS", errors: verdict.errors });
    // The version with something missing comes on screen, and the toast
    // names it: with two languages the error may be on the other one.
    if (verdict.kind === "show") {
      dispatch({ type: "SET_LOCALE", locale: verdict.locale });
      toast.error(errorText(verdict.toast));
      return;
    }
    // A WhatsApp campaign without its template stays on this step.
    if (verdict.kind === "stay") return;
    complete(STEP_OF.content);
  }

  // A step shows when it has been reached and nothing before it is reopened.
  const visible = (step: Step) =>
    state.step >= step && (editing === null || editing >= step);
  const folded = (step: Step) => state.step > step && editing !== step;

  const audienceRow = audienceRowOf({
    kind: state.kind,
    segmentName: state.segmentName,
    services: state.audience.services.map((id) =>
      serviceLabelIn(dashboardLocale, id),
    ),
    count: state.reach?.count ?? null,
  });
  const audienceSummary =
    audienceRow.value.kind === "appointment"
      ? [
          audienceRow.value.services.length > 0
            ? audienceRow.value.services.join(", ")
            : t("audience.appointment.anyService"),
          audienceRow.value.count !== null
            ? t("audience.appointment.reach", {
                count: audienceRow.value.count,
              })
            : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : `${
          audienceRow.value.name ??
          t(whatsapp ? "segment.everyone" : "segment.everyoneEmail")
        }${
          audienceRow.value.count !== null
            ? ` (${audienceRow.value.count})`
            : ""
        }`;
  const triggerSummary = state.trigger.event
    ? (appointmentTrigger(state.trigger) ??
      `${t(`trigger.event.${triggerEventKey(state.trigger.event, state.channel)}`)}${
        state.trigger.event === "after_booking"
          ? ` · ${state.trigger.days ?? 0} ${t("trigger.daysAfter")}`
          : state.trigger.event === "first_visit"
            ? ` · ${t("trigger.hoursAfterFirstVisit", { hours: state.trigger.hours ?? 0 })}`
            : ""
      }`)
    : "";
  // The template of each language, by name; one name when they share it.
  const whatsappVersions = whatsappBlocks(
    state.content.whatsapp,
    state.audience,
  );
  const chosenTemplateNames =
    templates.status === "ready"
      ? [
          ...new Set(
            requiredLocales(state.audience).flatMap((locale) => {
              const name = templates.templates.find(
                (tpl) => tpl.id === whatsappVersions[locale]?.templateId,
              )?.name;
              return name ? [name] : [];
            }),
          ),
        ]
      : [];
  const contentSummary = whatsapp
    ? chosenTemplateNames.join(" · ") || t("form.whatsapp.chosen")
    : requiredLocales(state.audience)
        .map((locale) => state.content[locale].subject)
        .filter(Boolean)
        .join(" · ");

  return (
    <div className="px-6 py-8 lg:px-10">
      <div className="mb-6 flex items-center justify-between gap-4">
        <h1 className="font-display text-petroleum-700 text-3xl">
          {state.id ? t("form.editTitle") : t("form.newTitle")}
        </h1>
        <div className="hidden items-center gap-3 sm:flex">
          <Button variant="outline" size="md" href="/dashboard/campaigns">
            {tCommon("cancel")}
          </Button>
          <Button
            variant="solid"
            size="md"
            disabled={state.submitting}
            onClick={() => void handleSaveDraft()}
          >
            {t("review.saveDraft")}
          </Button>
        </div>
      </div>

      {state.error && (
        <p className="mb-6 rounded-xl bg-red-100 px-4 py-3 text-sm text-red-600">
          {state.error}
        </p>
      )}

      <div className="flex flex-col gap-4">
        {/* ── Step 1: kind ── */}
        {folded(STEP_OF.kind) ? (
          <CompletedRow
            label={t("type.title")}
            value={`${
              whatsapp ? t("type.channelWhatsApp") : t("type.channelEmail")
            } · ${t(`type.${state.kind}`)}`}
            onEdit={() => reopen(STEP_OF.kind)}
          />
        ) : (
          <TypeStep
            state={state}
            dispatch={dispatch}
            onDone={() => complete(STEP_OF.kind)}
          />
        )}

        {/* ── Step 2: name ── */}
        {visible(STEP_OF.name) &&
          (folded(STEP_OF.name) ? (
            <CompletedRow
              label={t("form.name")}
              value={state.name}
              onEdit={() => reopen(STEP_OF.name)}
            />
          ) : (
            <NameStep
              state={state}
              dispatch={dispatch}
              onDone={() => void confirmName()}
            />
          ))}

        {/* ── Step 3: audience ── */}
        {visible(STEP_OF.audience) &&
          (folded(STEP_OF.audience) ? (
            <CompletedRow
              label={t(`steps.${audienceRow.label}`)}
              value={audienceSummary}
              onEdit={() => reopen(STEP_OF.audience)}
            />
          ) : (
            <AudienceStep
              state={state}
              dispatch={dispatch}
              count={audienceCount}
              onDone={confirmAudience}
            />
          ))}

        {/* ── Step 4: trigger, for the kinds that offer a choice ── */}
        {hasTriggerStep(state.kind) &&
          visible(STEP_OF.trigger) &&
          (folded(STEP_OF.trigger) ? (
            <CompletedRow
              label={t("trigger.title")}
              value={triggerSummary}
              onEdit={() => reopen(STEP_OF.trigger)}
            />
          ) : (
            <TriggerStep
              state={state}
              dispatch={dispatch}
              onDone={() => complete(STEP_OF.trigger)}
            />
          ))}

        {/* ── Step 5: where the words start from ── */}
        {!whatsapp &&
          visible(STEP_OF.template) &&
          (folded(STEP_OF.template) ? (
            <CompletedRow
              label={t("template.title")}
              // What was picked, by name, when this session picked it.
              value={startName ?? t("template.chosen")}
              onEdit={() => reopen(STEP_OF.template)}
            />
          ) : (
            <TemplateStep
              state={state}
              dispatch={dispatch}
              onDone={() => complete(STEP_OF.template)}
              onPick={setStartName}
            />
          ))}

        {/* ── Step 6: content ── */}
        {visible(STEP_OF.content) &&
          (folded(STEP_OF.content) ? (
            <CompletedRow
              label={t("steps.content")}
              value={contentSummary}
              onEdit={() => reopen(STEP_OF.content)}
            />
          ) : whatsapp ? (
            <WhatsAppStep
              state={state}
              dispatch={dispatch}
              templates={templates}
              onRetryTemplates={() => setTemplatesKey((n) => n + 1)}
              onDone={confirmContent}
            />
          ) : (
            <ContentStep
              state={state}
              dispatch={dispatch}
              onDone={confirmContent}
            />
          ))}

        {/* ── Step 7: review and send, or activate ── */}
        {visible(STEP_OF.review) && (
          <ReviewStep
            state={state}
            templates={templates}
            audienceCount={audienceCount}
            onLocale={(locale) => dispatch({ type: "SET_LOCALE", locale })}
            onTest={handleTest}
            onSchedule={handleSchedule}
            onSendNow={handleSendNow}
            onActivate={handleActivate}
          />
        )}
      </div>

      <div className="mt-6 grid grid-cols-2 gap-3 sm:hidden">
        <Button
          variant="outline"
          size="md"
          href="/dashboard/campaigns"
          className="w-full justify-center"
        >
          {tCommon("cancel")}
        </Button>
        <Button
          variant="solid"
          size="md"
          disabled={state.submitting}
          onClick={() => void handleSaveDraft()}
          className="w-full justify-center"
        >
          {t("review.saveDraft")}
        </Button>
      </div>
    </div>
  );
}
