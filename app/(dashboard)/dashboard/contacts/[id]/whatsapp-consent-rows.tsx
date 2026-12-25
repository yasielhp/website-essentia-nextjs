"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ToggleRow } from "@/components/dashboard/toggle-row";
import {
  clearWhatsAppSuppression,
  clearWhatsAppUnreachable,
  fetchWhatsAppSuppression,
  setMarketingConsent,
  setWhatsAppConsent,
} from "@/actions/contacts";
import { useDialogFocus } from "@/hooks/use-dialog-focus";
import {
  suppressionView,
  type SuppressionLookup,
} from "@/lib/whatsapp/suppression-ui";
import { Button } from "@/components/ui/button";
import { getAccessToken } from "@/lib/client-session";
import {
  marketingNotes,
  marketingRowState,
  whatsappConsentState,
  type ContactConsentColumns,
  type MarketingRowState,
  type WhatsAppPurpose,
} from "@/lib/whatsapp/consent";
import { toCampaignPhone } from "@/lib/whatsapp/phone";
import { shortDate } from "./consent-date";
import { WhatsAppConsentDialog } from "./whatsapp-consent-dialog";
import { notifySuccess } from "@/lib/feedback";

/** The hint under "News and offers" for each state, as keys of `whatsapp.marketing.hint`. */
const MARKETING_HINT: Record<MarketingRowState, string> = {
  on: "marketing.hint.on",
  off: "marketing.hint.off",
  email_only: "marketing.hint.emailOnly",
  whatsapp_only: "marketing.hint.whatsappOnly",
  opted_out: "marketing.hint.optedOut",
};

const MARKETING_NOTE = {
  no_email: "marketing.notes.noEmail",
  bounced: "marketing.notes.bounced",
  email_unsubscribed: "marketing.notes.emailUnsubscribed",
} as const;

/**
 * What this contact accepts, two switches: "Appointment notices" (WhatsApp)
 * and "News and offers", which is ONE consent for email AND WhatsApp, as it is
 * on the public booking form.
 *
 * Unlike the contact's details these do not wait for Save: a consent is an
 * event with a date. Turning one off is immediate. Turning one on asks first,
 * because it is the team speaking for the client and it clears the contact's
 * own STOP. Mounted only once the contact has loaded, so the first state is the
 * stored one.
 */
export function WhatsAppConsentRows({
  contactId,
  initial,
}: {
  contactId: string;
  initial: ContactConsentColumns;
}) {
  const t = useTranslations("dashboard.contacts.detail.whatsapp");
  const tToasts = useTranslations("dashboard.toasts");
  const [columns, setColumns] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  // Saved, but the provider's email list did not follow: said under the row,
  // never as a failure of the save.
  const [listWarning, setListWarning] = useState<"on" | "off" | null>(null);
  // A consent being turned on or withdrawn, waiting for the answer to the question.
  const [asking, setAsking] = useState<{
    purpose: WhatsAppPurpose;
    enabled: boolean;
  } | null>(null);
  // Meta's "this number has no WhatsApp", kept apart from the consents: a
  // save of a consent does not return it.
  const [unreachableAt, setUnreachableAt] = useState(
    initial.whatsapp_unreachable_at ?? null,
  );
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetFailed, setResetFailed] = useState(false);
  // The STOP list is by number. What it says is read once; a list that cannot
  // be read (its table may not exist yet) is the same as one that says nothing.
  const [suppression, setSuppression] = useState<SuppressionLookup>(null);
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removalFailed, setRemovalFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetchWhatsAppSuppression(getAccessToken(), contactId)
      .catch(() => null)
      .then((result) => {
        if (!cancelled) setSuppression(result);
      });
    return () => {
      cancelled = true;
    };
  }, [contactId]);

  const state = whatsappConsentState(columns);
  const marketing = marketingRowState(columns);
  const notes = marketingNotes(columns);
  // A consent is saved either way, but with no number a WhatsApp can reach
  // there will be no message: say so rather than let the date look like a promise.
  const noNumber = toCampaignPhone(columns.phone) === null;
  const noteId = (name: string) => `consent-note-${name}`;
  const marketingDescribedBy =
    [
      ...notes.map((note) => noteId(note)),
      ...(noNumber ? [noteId("no-number")] : []),
    ].join(" ") || undefined;

  async function save(purpose: WhatsAppPurpose, enabled: boolean) {
    setSaving(true);
    setFailed(false);
    setListWarning(null);
    try {
      const result =
        purpose === "marketing"
          ? await setMarketingConsent(getAccessToken(), contactId, enabled)
          : await setWhatsAppConsent(
              getAccessToken(),
              contactId,
              "appointments",
              enabled,
            );
      if (result.ok) {
        const { ok: _ok, ...stored } = result;
        void _ok;
        if ("emailListSynced" in stored) {
          const { emailListSynced, ...columnsOnly } = stored;
          setColumns((prev) => ({ ...prev, ...columnsOnly }));
          if (!emailListSynced) setListWarning(enabled ? "on" : "off");
        } else {
          setColumns((prev) => ({ ...prev, ...stored }));
        }
        notifySuccess(tToasts("consentSaved"));
      } else {
        setFailed(true);
      }
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
      setAsking(null);
    }
  }

  async function removeSuppression() {
    setRemoving(true);
    setRemovalFailed(false);
    try {
      const result = await clearWhatsAppSuppression(
        getAccessToken(),
        contactId,
      );
      if (result.ok) {
        notifySuccess(tToasts("suppressionRemoved"));
        setSuppression({ ok: true, suppressed: false });
        setConfirmingRemoval(false);
      } else {
        setRemovalFailed(true);
      }
    } catch {
      setRemovalFailed(true);
    } finally {
      setRemoving(false);
    }
  }

  async function resetUnreachable() {
    setResetting(true);
    setResetFailed(false);
    try {
      const result = await clearWhatsAppUnreachable(
        getAccessToken(),
        contactId,
      );
      if (result.ok) {
        notifySuccess(tToasts("unreachableReset"));
        setUnreachableAt(null);
        setConfirmingReset(false);
      } else {
        setResetFailed(true);
      }
    } catch {
      setResetFailed(true);
    } finally {
      setResetting(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {suppressionView(suppression) === "listed" && (
        <div
          role="status"
          className="flex flex-col gap-3 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          <p>{t("suppression.note")}</p>
          {confirmingRemoval ? (
            <RemovalConfirm
              busy={removing}
              onCancel={() => setConfirmingRemoval(false)}
              onConfirm={() => void removeSuppression()}
            />
          ) : (
            <div>
              <Button
                id="whatsapp-suppression-remove"
                variant="outline"
                size="sm"
                className="h-11 sm:h-8"
                onClick={() => setConfirmingRemoval(true)}
              >
                {t("suppression.removeLabel")}
              </Button>
            </div>
          )}
          {removalFailed && (
            <p role="alert" className="text-xs text-red-600">
              {t("suppression.error")}
            </p>
          )}
        </div>
      )}

      {unreachableAt && (
        <div
          role="status"
          className="flex flex-col gap-3 rounded-xl bg-yellow-50 px-4 py-3 text-sm text-yellow-800"
        >
          <div className="flex flex-col gap-1">
            <p className="font-medium">
              {t("unreachable", { date: shortDate(unreachableAt) })}
            </p>
            <p className="text-xs">{t("unreachableWhy")}</p>
          </div>
          {confirmingReset ? (
            <ResetConfirm
              busy={resetting}
              onCancel={() => setConfirmingReset(false)}
              onConfirm={() => void resetUnreachable()}
            />
          ) : (
            <div>
              <Button
                id="whatsapp-unreachable-reset"
                variant="outline"
                size="sm"
                className="h-11 sm:h-8"
                onClick={() => setConfirmingReset(true)}
              >
                {t("unreachableReset")}
              </Button>
            </div>
          )}
          {resetFailed && (
            <p role="alert" className="text-xs text-red-600">
              {t("unreachableError")}
            </p>
          )}
        </div>
      )}

      {state.optedOut && columns.whatsapp_opted_out_at && (
        <p
          role="status"
          className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {t("optedOutNote", {
            date: shortDate(columns.whatsapp_opted_out_at),
          })}
        </p>
      )}

      <ToggleRow
        checked={state.appointments === "accepted"}
        disabled={saving}
        label={t("appointments.label")}
        describedBy={noNumber ? noteId("no-number") : undefined}
        hint={
          state.appointments === "accepted" && columns.whatsapp_opted_in_at
            ? t("appointments.hintOn", {
                date: shortDate(columns.whatsapp_opted_in_at),
              })
            : t("appointments.hintOff")
        }
        onToggle={() =>
          setAsking({
            purpose: "appointments",
            enabled: state.appointments !== "accepted",
          })
        }
      />

      <ToggleRow
        checked={marketing === "on"}
        disabled={saving}
        label={t("marketing.label")}
        describedBy={marketingDescribedBy}
        hint={t(MARKETING_HINT[marketing], {
          date: columns.whatsapp_marketing_opted_in_at
            ? shortDate(columns.whatsapp_marketing_opted_in_at)
            : "",
        })}
        onToggle={() =>
          setAsking({ purpose: "marketing", enabled: marketing !== "on" })
        }
      />
      {listWarning && (
        <p
          role="status"
          className="rounded-xl bg-yellow-50 px-4 py-3 text-xs text-yellow-800"
        >
          {t(
            listWarning === "off"
              ? "marketing.listNotSyncedOff"
              : "marketing.listNotSynced",
          )}
        </p>
      )}
      {notes.map((note) => (
        <p
          key={note}
          id={noteId(note)}
          className="text-petroleum-400 px-1 text-xs"
        >
          {t(MARKETING_NOTE[note], {
            date: columns.newsletter_unsubscribed_at
              ? shortDate(columns.newsletter_unsubscribed_at)
              : "",
          })}
        </p>
      ))}

      {noNumber && (
        <p id={noteId("no-number")} className="text-petroleum-400 px-1 text-xs">
          {t("noNumber")}
        </p>
      )}

      {failed && (
        <p role="alert" className="px-1 text-xs text-red-500">
          {t("error")}
        </p>
      )}

      {asking && (
        <WhatsAppConsentDialog
          purpose={asking.purpose}
          enabled={asking.enabled}
          optedOut={state.optedOut}
          emailUnsubscribed={
            asking.purpose === "marketing" &&
            notes.includes("email_unsubscribed")
          }
          busy={saving}
          onConfirm={() => void save(asking.purpose, asking.enabled)}
          onCancel={() => setAsking(null)}
        />
      )}
    </div>
  );
}

/** "Take this number off the STOP list?"; focus to the safe answer and back. */
function RemovalConfirm({
  busy,
  onCancel,
  onConfirm,
}: {
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useTranslations("dashboard.contacts.detail.whatsapp.suppression");
  const ref = useRef<HTMLDivElement>(null);
  useDialogFocus(ref, () =>
    document.getElementById("whatsapp-suppression-remove"),
  );
  return (
    <div
      ref={ref}
      role="alertdialog"
      aria-label={t("removeConfirm")}
      className="flex flex-col gap-2"
    >
      <p className="text-xs">{t("removeConfirm")}</p>
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          className="h-11 sm:h-8"
          disabled={busy}
          onClick={onCancel}
        >
          {t("removeNo")}
        </Button>
        <Button
          size="sm"
          className="h-11 sm:h-8"
          disabled={busy}
          onClick={onConfirm}
        >
          {busy ? t("removing") : t("removeYes")}
        </Button>
      </div>
    </div>
  );
}

/** "Let this number receive messages again?"; focus to the safe answer and back to the button. */
function ResetConfirm({
  busy,
  onCancel,
  onConfirm,
}: {
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useTranslations("dashboard.contacts.detail.whatsapp");
  const tCommon = useTranslations("dashboard.common");
  const ref = useRef<HTMLDivElement>(null);
  useDialogFocus(ref, () =>
    document.getElementById("whatsapp-unreachable-reset"),
  );
  return (
    <div
      ref={ref}
      role="alertdialog"
      aria-label={t("unreachableConfirm")}
      className="flex flex-col gap-2"
    >
      <p className="text-xs">{t("unreachableConfirm")}</p>
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          className="h-11 sm:h-8"
          disabled={busy}
          onClick={onCancel}
        >
          {tCommon("cancel")}
        </Button>
        <Button
          size="sm"
          className="h-11 sm:h-8"
          disabled={busy}
          onClick={onConfirm}
        >
          {busy ? t("unreachableResetting") : t("unreachableConfirmYes")}
        </Button>
      </div>
    </div>
  );
}
