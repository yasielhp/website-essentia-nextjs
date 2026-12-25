"use client";

import type { Dispatch } from "react";
import { useTranslations } from "next-intl";
import {
  IconCalendar,
  IconBell,
  IconChat,
  IconCheck,
  IconEdit,
  IconMail,
  IconSettings,
  IconWorld,
} from "@/components/ui/icons";
import { OptionSelect, type SelectOption } from "@/components/ui/option-select";
import { kindChoices } from "@/lib/campaigns/kind-choices";
import type { CampaignChannel, CampaignKind } from "@/types/campaign";
import { AVAILABLE_KINDS, type FormAction, type FormState } from "./form-state";

const KINDS: { kind: CampaignKind; icon: React.ReactNode }[] = [
  { kind: "standard", icon: <IconMail /> },
  { kind: "automated", icon: <IconSettings /> },
  { kind: "autoresponder", icon: <IconCheck /> },
  { kind: "split", icon: <IconEdit /> },
  { kind: "rss", icon: <IconWorld /> },
  { kind: "dateBased", icon: <IconCalendar /> },
  { kind: "appointment", icon: <IconBell /> },
];

/**
 * The first card: the channel, and what kind of send this is, as two selects
 * (each kind with its picture, name and description). On a new campaign both
 * start empty, and the kind waits for the channel, which decides the list. Choosing a kind is advancing, as
 * picking a service is in the booking form; the arrow keys only walk the list
 * (they do not choose), so passing over a kind does not change the campaign.
 *
 * The kinds this channel cannot be are not in the list at all. One that does
 * not exist yet is shown greyed, as coming soon, and so is one a saved
 * campaign cannot become.
 */
export function TypeStep({
  state,
  dispatch,
  onDone,
}: {
  state: FormState;
  dispatch: Dispatch<FormAction>;
  onDone: () => void;
}) {
  const t = useTranslations("dashboard.campaigns.type");
  const tCommon = useTranslations("dashboard.common");

  // A saved campaign keeps its channel: its recipients and report only mean
  // something in one.
  const channelLocked = state.id !== null;
  // Only the kinds this channel can be; the others are not shown at all.
  const choices = kindChoices({
    order: KINDS.map(({ kind }) => kind),
    implemented: AVAILABLE_KINDS,
    channel: state.channel,
    saved: state.id !== null,
    savedKind: state.savedKind,
  });
  const anyKindLocked = choices.some((c) => c.implemented && !c.available);
  const options: SelectOption<CampaignKind | "">[] = choices.map((choice) => {
    const kind = choice.kind;
    return {
      value: kind,
      label: t(kind),
      desc:
        state.channel === "whatsapp" && kind === "standard"
          ? t("standardDescWhatsApp")
          : state.channel === "whatsapp" && kind === "autoresponder"
            ? t("autoresponderDescWhatsApp")
            : t(`${kind}Desc`),
      icon: KINDS.find((k) => k.kind === kind)?.icon,
      badge: choice.implemented ? undefined : t("comingSoon"),
      disabled: !choice.available,
    };
  });
  const channelOptions: SelectOption<CampaignChannel | "">[] = [
    { value: "email", label: t("channelEmail"), icon: <IconMail /> },
    { value: "whatsapp", label: t("channelWhatsApp"), icon: <IconChat /> },
  ];
  const { chosen, fieldErrors } = state;

  return (
    <section className="border-sand-200 animate-fade-in-up rounded-2xl border bg-white p-6">
      <h2 className="text-petroleum-500 mb-3 text-sm font-semibold">
        {t("channel")}
      </h2>
      <OptionSelect
        id="campaign-channel"
        ariaLabel={t("channel")}
        value={chosen.channel ? state.channel : ""}
        options={channelOptions}
        placeholder={tCommon("selectOption")}
        disabled={channelLocked || state.submitting}
        invalid={Boolean(fieldErrors.channel)}
        ariaDescribedBy="campaign-channel-note"
        // Only an activated option chooses: the arrows walk the list.
        commitOnArrows={false}
        onChange={(channel) =>
          channel !== "" && dispatch({ type: "SET_CHANNEL", channel })
        }
      />
      <p
        id="campaign-channel-note"
        className={`mt-2 mb-6 text-xs ${fieldErrors.channel ? "text-red-600" : "text-petroleum-400"}`}
      >
        {channelLocked
          ? t("channelLocked")
          : fieldErrors.channel
            ? tCommon("selectRequired")
            : ""}
      </p>

      <h2
        id="campaign-kind-label"
        className="text-petroleum-500 mb-3 text-sm font-semibold"
      >
        {t("title")}
      </h2>
      {anyKindLocked && (
        <p className="text-petroleum-400 mb-3 text-xs">{t("kindLocked")}</p>
      )}
      <OptionSelect
        id="campaign-kind"
        ariaLabel={t("title")}
        value={chosen.kind ? state.kind : ""}
        options={options}
        placeholder={
          chosen.channel ? tCommon("selectOption") : t("channelFirst")
        }
        disabled={!chosen.channel || state.submitting}
        invalid={Boolean(fieldErrors.kind)}
        ariaDescribedBy={fieldErrors.kind ? "campaign-kind-error" : undefined}
        // Only an activated option chooses: the arrows walk the list.
        commitOnArrows={false}
        onChange={(kind) => {
          if (kind === "") return;
          dispatch({ type: "SET_KIND", kind });
          onDone();
        }}
      />
      {fieldErrors.kind && (
        <p id="campaign-kind-error" className="mt-2 text-xs text-red-600">
          {tCommon("selectRequired")}
        </p>
      )}
      {/* Who each channel writes to, under the types it applies to. */}
      {chosen.channel && (
        <p className="text-petroleum-400 mt-4 text-xs">
          {state.channel === "whatsapp"
            ? t("consentNoteWhatsApp")
            : t("consentNoteEmail")}
        </p>
      )}
    </section>
  );
}
