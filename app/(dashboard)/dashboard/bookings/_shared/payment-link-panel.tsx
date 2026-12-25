"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { INPUT_CLASS } from "@/constants/form-styles";
import type { SupportedLocale } from "@/utils/format";
import { copyText } from "./copy-text";
import { deadlineParts } from "./payment-link-reply";
import { notifySuccess } from "@/lib/feedback";

/** How long "Enlace copiado" stays under the button. */
const COPIED_MS = 4000;

/**
 * A payment link, ready to send: the address in a read-only field, a button
 * that copies it, until when it works, and what to do with it.
 *
 * Shared by the new booking screen (right after the booking is made) and the
 * booking's own page (after «Generar enlace nuevo»), because the address of a
 * link cannot be read back later: this is the one moment the team can copy it.
 *
 * "Copied" is said only when the browser reported that it copied. When it
 * refuses (an insecure page, an old browser) the field's text is selected and
 * the screen says to copy it by hand.
 */
export function PaymentLinkPanel({
  url,
  expiresAt,
  linkLocale,
  locale,
}: {
  url: string;
  /** UTC instant, as the server gave it. */
  expiresAt: string;
  /** The language the client will see the payment page in. */
  linkLocale: "en" | "es";
  /** The dashboard's language: how the deadline is written. */
  locale: SupportedLocale;
}) {
  const t = useTranslations("dashboard.bookings.payLink.panel");
  const tToasts = useTranslations("dashboard.toasts");
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const deadline = deadlineParts(expiresAt, locale);

  // A pending timer must not set state on a panel that is gone.
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  async function handleCopy() {
    if (timer.current) clearTimeout(timer.current);
    const copied = await copyText(url);
    if (copied) {
      notifySuccess(tToasts("linkCopied"));
      setCopy("copied");
      timer.current = setTimeout(() => setCopy("idle"), COPIED_MS);
      return;
    }
    setCopy("failed");
    // So the desk can copy it by hand.
    inputRef.current?.focus();
    inputRef.current?.select();
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-1.5">
        <label
          htmlFor={inputId}
          className="text-petroleum-500 text-xs font-medium"
        >
          {t("linkLabel")}
        </label>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            id={inputId}
            ref={inputRef}
            type="text"
            readOnly
            value={url}
            onFocus={(e) => e.currentTarget.select()}
            autoComplete="off"
            spellCheck={false}
            className={`${INPUT_CLASS} min-w-0 font-mono`}
          />
          <Button
            type="button"
            variant="outline"
            size="md"
            onClick={() => void handleCopy()}
          >
            {t("copy")}
          </Button>
        </div>
        <p
          role="status"
          aria-live="polite"
          className={[
            "min-h-4 text-xs",
            copy === "failed" ? "text-red-600" : "text-petroleum-500",
          ].join(" ")}
        >
          {copy === "copied" && t("copied")}
          {copy === "failed" && t("copyFailed")}
        </p>
      </div>

      {deadline && (
        <p className="text-petroleum-700 text-sm font-medium">
          {t("validUntil", deadline)}
        </p>
      )}
      <p className="text-petroleum-400 text-xs">{t("reminder")}</p>
      <p className="text-petroleum-400 text-xs">
        {t("viewedIn", { language: linkLocale })}
      </p>
    </div>
  );
}
