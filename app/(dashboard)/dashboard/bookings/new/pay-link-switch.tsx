"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import { ToggleRow } from "@/components/dashboard/toggle-row";
import type { PayLinkBlocker } from "./pay-link";

/**
 * «Cobrar por enlace de pago»: the switch that makes the booking «pendiente de
 * pago» and gives back a link for the client to pay it with.
 *
 * It is always drawn once there is an hour. When something is in the way (the
 * place is not the centre, a bonus is in use, money is already noted at the
 * counter) the switch is off and locked and the line under it says what to
 * change, so nobody wonders where it went. While it is on, the counter's money
 * fields are not shown and a line says why.
 */
export function PayLinkSwitch({
  checked,
  blocker,
  disabled = false,
  onToggle,
}: {
  checked: boolean;
  /** Why it cannot be used now; null when it can. */
  blocker: PayLinkBlocker | null;
  disabled?: boolean;
  onToggle: () => void;
}) {
  const t = useTranslations("dashboard.bookings.payLink.switch");
  const noteId = useId();
  const note = checked ? t("locked") : blocker ? t(`blocked.${blocker}`) : null;

  return (
    <div className="space-y-2">
      <ToggleRow
        checked={checked}
        onToggle={onToggle}
        label={t("label")}
        hint={t("hint")}
        disabled={disabled || (!checked && blocker !== null)}
        describedBy={note ? noteId : undefined}
      />
      {note && (
        <p id={noteId} className="text-petroleum-500 px-1 text-xs">
          {note}
        </p>
      )}
    </div>
  );
}
