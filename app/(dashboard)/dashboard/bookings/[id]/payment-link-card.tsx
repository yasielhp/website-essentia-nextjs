"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { createPaymentLink } from "@/actions/payment-link";
import { Button } from "@/components/ui/button";
import { getAccessToken } from "@/lib/client-session";
import type { SupportedLocale } from "@/utils/format";
import { PaymentLinkPanel } from "../_shared/payment-link-panel";
import {
  deadlineParts,
  payLinkErrorKey,
  requestPayLink,
  type PayLinkError,
  type PayLinkIssued,
} from "../_shared/payment-link-reply";
import { notifySuccess } from "@/lib/feedback";
import type { PayLinkCardView } from "./payment-link-view";

/**
 * The payment link of a booking the team made «pendiente de pago»: whether its
 * hour is held and until when, and a button that makes a new link (24 hours at
 * most).
 *
 * The address of a link cannot be read back later, so the one just made is
 * kept HERE, under the booking it belongs to, and the page re-reading the
 * booking (to show the new deadline and the history line) does not take it
 * away. What the card shows is decided by `payLinkCardView`: the page only
 * draws this when there is something to say.
 */
export function PaymentLinkCard({
  bookingId,
  view,
  locale,
  onIssued,
}: {
  bookingId: string;
  view: Extract<PayLinkCardView, { show: true }>;
  locale: SupportedLocale;
  /** Called after a link was made, so the page reads the booking again. */
  onIssued: () => void;
}) {
  const t = useTranslations("dashboard.bookings.payLink.card");
  const tErrors = useTranslations("dashboard.bookings.payLink.errors");
  const tToasts = useTranslations("dashboard.toasts");
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<PayLinkError | null>(null);
  // Kept with its booking: moving to another booking never shows this link.
  const [issued, setIssued] = useState<{
    bookingId: string;
    link: PayLinkIssued;
  } | null>(null);
  const link = issued?.bookingId === bookingId ? issued.link : null;
  const when = deadlineParts(view.heldUntil, locale);

  async function handleIssue() {
    // A ref, not `busy`: a second click lands before the re-render.
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    const outcome = await requestPayLink(() =>
      createPaymentLink(getAccessToken(), { bookingId }),
    );
    busyRef.current = false;
    setBusy(false);
    if (outcome.kind === "issued") {
      setIssued({ bookingId, link: outcome.link });
      notifySuccess(tToasts("payLinkCreated"));
      onIssued();
    } else {
      setError(outcome.error);
    }
  }

  return (
    <div className="border-sand-200 rounded-2xl border bg-white p-6">
      <h2 className="text-petroleum-500 mb-4 text-sm font-semibold">
        {t("title")}
      </h2>

      {view.hold === "held" && when && (
        <p className="text-petroleum-700 text-sm font-medium">
          {t("held", when)}
        </p>
      )}
      {view.hold === "expired" && when && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
          <p className="text-sm font-semibold text-amber-900">
            {t("expired", when)}
          </p>
        </div>
      )}
      {view.hold === "none" && (
        <p className="text-petroleum-400 text-xs">{t("intro")}</p>
      )}

      {/* Held or expired but no new link can be made (the session began, say):
      the reason, in words. */}
      {!view.canIssue && view.problem && (
        <p className="text-petroleum-400 mt-3 text-xs">
          {tErrors(payLinkErrorKey(view.problem))}
        </p>
      )}

      {view.canIssue && (
        <div className="mt-4">
          <Button
            type="button"
            variant="outline"
            size="md"
            onClick={() => void handleIssue()}
            disabled={busy}
          >
            {busy
              ? t("generating")
              : t(view.hold === "none" ? "generate" : "generateNew")}
          </Button>
        </div>
      )}

      {error && (
        <p
          role="alert"
          className="mt-3 rounded-xl bg-red-100 px-4 py-3 text-sm text-red-600"
        >
          {tErrors(error)}
        </p>
      )}

      {link && (
        <div className="border-sand-200 mt-5 border-t pt-5">
          <PaymentLinkPanel
            url={link.url}
            expiresAt={link.expiresAt}
            linkLocale={link.locale}
            locale={locale}
          />
          <p className="text-petroleum-400 mt-3 text-xs">{t("earlierLinks")}</p>
        </div>
      )}
    </div>
  );
}
