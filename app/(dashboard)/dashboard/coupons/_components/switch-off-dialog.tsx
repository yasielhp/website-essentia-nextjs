"use client";

import { useTranslations } from "next-intl";
import { ConfirmDialog } from "../../settings/messages/email/confirm-dialog";

/**
 * What the switch asks before it stops a coupon. Turning OFF is never done at
 * once: it says what it stops (the coupon stops working for new bookings; a
 * booking already waiting for its payment keeps it only until it checks out),
 * and the dialog is where the saving is seen and a failure shown. The one question, for the list and for a coupon's own page.
 */
export function SwitchOffDialog({
  code,
  returnTo,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  code: string;
  /** The id of the switch that asked: focus goes back to it. */
  returnTo: string;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const tSwitch = useTranslations("dashboard.coupons.switch");
  return (
    <ConfirmDialog
      title={tSwitch("offTitle", { code })}
      body={tSwitch("offBody")}
      note={tSwitch("offNote")}
      error={error}
      yesLabel={tSwitch("offYes")}
      workingLabel={tSwitch("offWorking")}
      noLabel={tSwitch("offNo")}
      returnTo={returnTo}
      busy={busy}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}
