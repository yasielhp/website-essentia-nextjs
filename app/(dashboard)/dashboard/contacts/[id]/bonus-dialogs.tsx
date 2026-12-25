"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { updateContactBonus, voidContactBonus } from "@/actions/bonuses";
import { INPUT_CLASS } from "@/constants/form-styles";
import { getAccessToken } from "@/lib/client-session";
import { notifyError, notifySuccess } from "@/lib/feedback";
import type { ContactBonus } from "@/types/bonus";
import { ConfirmDialog } from "../../settings/messages/email/confirm-dialog";

/** Changing and voiding a sold bonus. */

type DialogProps = {
  bonus: ContactBonus;
  onClose: () => void;
  onDone: () => void;
};

const LABEL_CLASS = "text-petroleum-500 flex flex-col gap-1.5 text-xs";

export function EditBonusDialog({ bonus, onClose, onDone }: DialogProps) {
  const t = useTranslations("dashboard.contacts.detail.bonuses");
  const [sessions, setSessions] = useState(String(bonus.sessionsTotal));
  const [expiresAt, setExpiresAt] = useState(bonus.expiresAt);
  const [notes, setNotes] = useState(bonus.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    // Only what was changed is sent, so an untouched field never overwrites
    // what somebody else saved meanwhile.
    const changes = {
      ...(Number(sessions) !== bonus.sessionsTotal
        ? { sessionsTotal: Number(sessions) }
        : {}),
      ...(expiresAt !== bonus.expiresAt ? { expiresAt } : {}),
      ...(notes.trim() !== (bonus.notes ?? "") ? { notes } : {}),
    };
    if (Object.keys(changes).length === 0) {
      onClose();
      return;
    }
    const result = await updateContactBonus(getAccessToken(), {
      bonusId: bonus.id,
      ...changes,
    }).catch(() => ({ error: "failed" as const }));
    setBusy(false);
    if (result.error) {
      const message = t(`updateError.${result.error}`);
      setError(message);
      notifyError(message);
      return;
    }
    notifySuccess(t("updated"));
    onDone();
  }

  return (
    <ConfirmDialog
      title={t("editDialog.title")}
      error={error}
      yesLabel={t("editDialog.confirm")}
      yesVariant="solid"
      workingLabel={t("editDialog.saving")}
      noLabel={t("dialog.cancel")}
      returnTo={`bonus-edit-${bonus.id}`}
      busy={busy}
      onCancel={onClose}
      onConfirm={() => void save()}
    >
      <label className={LABEL_CLASS}>
        {t("editDialog.sessions")}
        <input
          type="number"
          inputMode="numeric"
          min={Math.max(1, bonus.used)}
          max={50}
          value={sessions}
          onChange={(e) => setSessions(e.target.value)}
          disabled={busy}
          className={INPUT_CLASS}
        />
      </label>
      <label className={LABEL_CLASS}>
        {t("editDialog.expires")}
        <input
          type="date"
          min={bonus.purchasedAt.slice(0, 10)}
          value={expiresAt}
          onChange={(e) => setExpiresAt(e.target.value)}
          disabled={busy}
          className={INPUT_CLASS}
        />
      </label>
      <label className={LABEL_CLASS}>
        {t("editDialog.notes")}
        <textarea
          rows={2}
          maxLength={500}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          disabled={busy}
          className={INPUT_CLASS + " resize-none"}
        />
      </label>
    </ConfirmDialog>
  );
}

export function VoidBonusDialog({
  bonus,
  today,
  onClose,
  onDone,
}: DialogProps & { today: string }) {
  const t = useTranslations("dashboard.contacts.detail.bonuses");
  const tBonuses = useTranslations("dashboard.bonuses");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sessions already booked and still to come: voiding leaves them.
  const upcoming = bonus.bookings.filter(
    (b) =>
      (b.status === "pending" || b.status === "confirmed") &&
      (b.date ?? "") >= today,
  ).length;

  async function confirm() {
    setBusy(true);
    setError(null);
    const result = await voidContactBonus(getAccessToken(), {
      bonusId: bonus.id,
      reason,
    }).catch(() => ({ error: "failed" as const }));
    setBusy(false);
    if (result.error) {
      const message = t(`voidError.${result.error}`);
      setError(message);
      notifyError(message);
      return;
    }
    notifySuccess(t("voidedToast"));
    onDone();
  }

  return (
    <ConfirmDialog
      title={t("voidDialog.title")}
      body={t("voidDialog.body", {
        bonus: tBonuses("label", { sessions: bonus.sessionsTotal }),
      })}
      note={
        upcoming > 0 ? t("voidDialog.upcoming", { count: upcoming }) : undefined
      }
      error={error}
      yesLabel={t("voidDialog.confirm")}
      workingLabel={t("voidDialog.voiding")}
      noLabel={t("dialog.cancel")}
      returnTo={`bonus-void-${bonus.id}`}
      busy={busy}
      onCancel={onClose}
      onConfirm={() => void confirm()}
    >
      <label className={LABEL_CLASS}>
        {t("voidDialog.reason")}
        <textarea
          rows={2}
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          disabled={busy}
          className={INPUT_CLASS + " resize-none"}
        />
      </label>
    </ConfirmDialog>
  );
}
