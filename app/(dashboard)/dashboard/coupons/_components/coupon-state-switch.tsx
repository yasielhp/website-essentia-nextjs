"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { setCouponActive } from "@/actions/coupons";
import { getAccessToken } from "@/lib/client-session";
import { notifySuccess } from "@/lib/feedback";
import { switchNotice, switchPress } from "@/lib/coupons/form-submit";
import { MessageSwitch } from "../../settings/messages/email/message-switch";
import { SwitchOffDialog } from "./switch-off-dialog";

/**
 * The state of a coupon that exists, on its own page. An edit does NOT write
 * the switch (that belongs to `setCouponActive`, so a form left open for an
 * hour cannot turn back on a coupon somebody switched off meanwhile), so the
 * switch here is the real one: it saves at once, turning OFF asks first, and
 * it says in words that nothing is ever deleted. What it saved comes back
 * through `onChanged` with the `updatedAt` the write made (null when the
 * answer did not carry it), which the form needs for its own next save.
 */
export function CouponStateSwitch({
  couponId,
  code,
  active,
  disabled,
  onChanged,
}: {
  couponId: string;
  code: string;
  active: boolean;
  disabled: boolean;
  onChanged: (active: boolean, updatedAt: string | null) => void;
}) {
  const t = useTranslations("dashboard.coupons");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const id = "coupon-state-switch";

  async function write(next: boolean): Promise<string | null> {
    setBusy(true);
    let problem: string | null = null;
    try {
      const reply = await setCouponActive(getAccessToken(), couponId, next);
      const key = switchNotice(reply);
      if (key === null && reply.ok) {
        onChanged(next, reply.updatedAt ?? null);
        notifySuccess(
          t(next ? "switch.turnedOn" : "switch.turnedOff", { code }),
        );
      } else {
        problem = t(`errors.${key ?? "generic"}`);
      }
    } catch {
      problem = t("errors.generic");
    }
    setBusy(false);
    return problem;
  }

  function press() {
    if (busy) return;
    if (switchPress(active) === "write") {
      void write(true).then((problem) => {
        if (problem !== null) setFailure(problem);
      });
    } else {
      setFailure(null);
      setAsking(true);
    }
  }

  return (
    <div
      className={`flex items-center justify-between gap-4 rounded-2xl border p-4 ${
        active
          ? "border-petroleum-100 bg-petroleum-50"
          : "border-sand-200 bg-sand-50"
      }`}
    >
      <div className="flex flex-col gap-0.5">
        <p className="text-petroleum-700 text-sm font-medium">
          {t("limits.active")}
        </p>
        <p className="text-petroleum-400 text-xs">{t("limits.activeHint")}</p>
        {failure && !asking && (
          <p role="alert" className="mt-1 text-xs text-red-600">
            {failure}
          </p>
        )}
      </div>
      <MessageSwitch
        id={id}
        label={t("switch.label", { code })}
        checked={active}
        busy={busy}
        locked={undefined}
        onToggle={disabled ? () => {} : press}
      />
      {asking && (
        <SwitchOffDialog
          code={code}
          returnTo={id}
          busy={busy}
          error={failure}
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            void write(false).then((problem) => {
              if (problem === null) setAsking(false);
              else setFailure(problem);
            });
          }}
        />
      )}
    </div>
  );
}
