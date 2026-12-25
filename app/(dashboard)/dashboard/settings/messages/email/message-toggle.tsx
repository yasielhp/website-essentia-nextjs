"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { setMessageEnabled } from "@/actions/message-templates";
import { getAccessToken } from "@/lib/client-session";
import { notifySuccess } from "@/lib/feedback";
import type { ListRow } from "@/lib/messages/list-rows";
import {
  switchTarget,
  type SwitchSummary,
} from "@/lib/messages/reminder-switch";
import { useEmailActionText, useEmailActionToast } from "./action-error";
import { ConfirmDialog } from "./confirm-dialog";
import { MessageSwitch } from "./message-switch";

const SWITCH_ID = "message-state-switch";

/**
 * The switch of a message, in the header of its own page: one for all the
 * languages of the message on that channel. It saves at once, apart from the
 * text (Save never touches it).
 *
 * Turning on is not asked and is shown at once, with a loading state, and put
 * back with a notice if it fails. Turning off is asked first, in a modal that
 * says what it will stop; the dialog is the loading state, shows a failure
 * inside it and closes on success. A message that is partly off (old data) is
 * turned ON, which makes both languages agree.
 *
 * A WhatsApp message with no template in any language has nothing to switch
 * on: it is drawn off and cannot be pressed.
 */
export function MessageToggle({
  row,
  onSaved,
}: {
  row: ListRow;
  /** The state just saved, for what the page says about it elsewhere. */
  onSaved?: (enabled: boolean) => void;
}) {
  const t = useTranslations("dashboard.messages.email");
  const tKeys = useTranslations("dashboard.messages.keys");
  const tToasts = useTranslations("dashboard.toasts");
  const showError = useEmailActionToast();
  const failureText = useEmailActionText();
  // What it was last told to be here, until the page is loaded again.
  const [told, setTold] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const locked = row.type === "whatsapp" && !row.hasTemplate;
  const off: SwitchSummary = { state: "off", offLocales: [...row.locales] };
  const summary: SwitchSummary = locked
    ? off
    : told === null
      ? row.switch
      : told
        ? { state: "on", offLocales: [] }
        : off;
  const name = tKeys(row.key);
  const type = t(`switch.channel.${row.type}`);

  async function write(enabled: boolean) {
    const before = told;
    setBusy(true);
    setFailure(null);
    if (enabled) setTold(true);
    const failed = (reply: Parameters<typeof showError>[0]) => {
      if (enabled) {
        // Put back: it did not save.
        setTold(before);
        showError(reply);
        return;
      }
      const text = failureText(reply);
      setFailure(
        text.description ? `${text.title} ${text.description}` : text.title,
      );
    };
    try {
      const result = await setMessageEnabled(
        getAccessToken(),
        row.key,
        row.type,
        enabled,
      );
      if (result.ok) {
        setTold(enabled);
        setAsking(false);
        onSaved?.(enabled);
        notifySuccess(enabled ? t("switch.turnedOn") : tToasts("messageOff"));
      } else failed(result);
    } catch {
      failed({ error: "generic" });
    }
    setBusy(false);
  }

  function press() {
    if (busy) return;
    if (switchTarget(summary)) {
      void write(true);
    } else {
      setFailure(null);
      setAsking(true);
    }
  }

  return (
    <>
      <span className="flex items-center gap-2">
        <span
          aria-hidden={summary.state === "partial" ? undefined : true}
          className="text-petroleum-500 text-sm"
        >
          {summary.state === "partial"
            ? t("switch.partial", {
                languages: summary.offLocales
                  .map((l) => t(`locales.${l}`))
                  .join(", "),
              })
            : t(summary.state === "on" ? "switch.on" : "switch.off")}
        </span>
        <MessageSwitch
          id={SWITCH_ID}
          label={t("switch.label", { name, type })}
          checked={summary.state === "on"}
          busy={busy}
          locked={locked ? t("switch.needsSetup") : undefined}
          onToggle={press}
        />
      </span>
      {asking && (
        <ConfirmDialog
          title={t("switch.offDialog.title", { name, type })}
          body={t(`switch.offDialog.body.${row.type}.${row.key}`)}
          error={failure}
          yesLabel={t("switch.offDialog.yes")}
          workingLabel={t("switch.offDialog.working")}
          noLabel={t("resetNo")}
          returnTo={SWITCH_ID}
          busy={busy}
          onCancel={() => setAsking(false)}
          onConfirm={() => void write(false)}
        />
      )}
    </>
  );
}
