"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import type { SupportedLocale } from "@/utils/format";
import { PaymentLinkPanel } from "../_shared/payment-link-panel";
import type { PayLinkOutcome } from "../_shared/payment-link-reply";

/**
 * What the desk sees after making a booking charged by payment link: the
 * booking exists and is waiting for the client's payment, here is the link to
 * send her, and a way to the booking.
 *
 * It takes the screen's place instead of leaving the page, because the link's
 * address can be read only now. When the link could not be made, the booking
 * stands and the screen says so, with the reason and the way to make it again
 * from the booking's page.
 */
export function PayLinkResult({
  bookingId,
  outcome,
  locale,
}: {
  bookingId: string;
  outcome: PayLinkOutcome;
  locale: SupportedLocale;
}) {
  const t = useTranslations("dashboard.bookings.payLink.result");
  const tErrors = useTranslations("dashboard.bookings.payLink.errors");

  return (
    <div className="px-6 py-8 lg:px-10">
      <h1 className="font-display text-petroleum-700 mb-6 text-3xl">
        {outcome.kind === "issued" ? t("title") : t("titleNoLink")}
      </h1>

      <div className="border-sand-200 max-w-2xl rounded-2xl border bg-white p-6">
        {outcome.kind === "issued" ? (
          <PaymentLinkPanel
            url={outcome.link.url}
            expiresAt={outcome.link.expiresAt}
            linkLocale={outcome.link.locale}
            locale={locale}
          />
        ) : (
          <div
            role="alert"
            className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3"
          >
            <p className="text-sm font-semibold text-amber-900">
              {t("noLink")}
            </p>
            <p className="mt-1 text-xs text-amber-800">
              {t("reason", { reason: tErrors(outcome.error) })}
            </p>
          </div>
        )}

        <div className="mt-6">
          <Button
            variant="solid"
            size="md"
            href={`/dashboard/bookings/${encodeURIComponent(bookingId)}`}
          >
            {t("goToBooking")}
          </Button>
        </div>
      </div>
    </div>
  );
}
