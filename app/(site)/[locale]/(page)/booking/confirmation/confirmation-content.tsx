"use client";

import { useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { CheckCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PayInFullNote } from "@/components/sections/booking/pay-in-full-note";
import { settleUsedCode } from "@/lib/coupons/applied-code";
import { formatBookingDate, type SupportedLocale } from "@/utils/format";

export function ConfirmationContent() {
  const t = useTranslations("booking.confirmation");
  const locale = useLocale();
  const searchParams = useSearchParams();
  const service =
    searchParams.get("service") ?? searchParams.get("description") ?? "";
  const dateStr = searchParams.get("date");
  const time = searchParams.get("time") ?? "";
  const phone = searchParams.get("phone") ?? "";
  // Reached from the form when the booking turned out to be paid already: no
  // new charge was made, and the page says so instead of "processed".
  const alreadyPaid = searchParams.get("already") === "paid";
  const byGift = searchParams.get("paid") === "gift";

  // The booking is paid: the coupon it used is spent, and must not come back
  // on the next booking from this browser. Only THAT coupon: another code she
  // holds (one refused for this treatment, one the online discount beat) was
  // not used by this booking and stays hers. Both ways here (the bank's return
  // and "already paid") mean the same.
  useEffect(() => {
    settleUsedCode();
  }, []);

  // Only the date portion, so the day never shifts with the UTC offset.
  const dateIso = dateStr?.split("T")[0];
  const formattedDate = dateIso
    ? formatBookingDate(dateIso, locale as SupportedLocale)
    : null;

  const hasDetails = service || formattedDate || time;

  return (
    <section className="bg-sand-50 flex min-h-dvh flex-col items-center justify-center px-5 py-24">
      <div className="w-full max-w-md">
        {/* Icon */}
        <div className="bg-petroleum-700 mx-auto mb-8 flex size-16 items-center justify-center rounded-full">
          <CheckCircle className="text-sand-50" size={28} strokeWidth={2.5} />
        </div>

        {/* Heading */}
        <div className="mb-8 text-center">
          <h1 className="font-display text-petroleum-700 text-3xl md:text-4xl">
            {alreadyPaid ? t("alreadyPaid.heading") : t("heading")}
          </h1>
          <p className="text-petroleum-400 mt-3 leading-relaxed text-balance">
            {alreadyPaid
              ? t("alreadyPaid.body")
              : byGift
                ? t("gift.body")
                : t("body")}
          </p>
        </div>

        {/* Detail card */}
        {hasDetails && (
          <div className="border-sand-200 divide-sand-100 mb-6 divide-y rounded-2xl border bg-white">
            {service && (
              <div className="flex items-center justify-between px-5 py-3.5">
                <span className="text-petroleum-400 text-sm">
                  {t("detail.service")}
                </span>
                <span className="text-petroleum-700 text-sm font-medium">
                  {service}
                </span>
              </div>
            )}
            {formattedDate && (
              <div className="flex items-center justify-between px-5 py-3.5">
                <span className="text-petroleum-400 text-sm">
                  {t("detail.date")}
                </span>
                <span className="text-petroleum-700 text-sm font-medium">
                  {formattedDate}
                </span>
              </div>
            )}
            {time && (
              <div className="flex items-center justify-between px-5 py-3.5">
                <span className="text-petroleum-400 text-sm">
                  {t("detail.time")}
                </span>
                <span className="text-petroleum-700 text-sm font-medium">
                  {time}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Why the whole price was paid now: the time is hers alone. Also for
            a booking that was already paid: it is as true of that one. */}
        {!byGift && (
          <div className="mb-6">
            <PayInFullNote align="center" />
          </div>
        )}

        {/* Contact note */}
        <p className="text-petroleum-400 mb-8 text-center text-sm leading-relaxed">
          {phone
            ? t.rich("contactNoteWithPhone", {
                phoneValue: phone,
                phone: (chunks) => (
                  <span className="text-petroleum-600 font-medium">
                    {chunks}
                  </span>
                ),
              })
            : t("contactNote")}
        </p>

        {/* CTA */}
        <Button variant="solid" size="md" href="/" className="w-full">
          {t("cta")}
        </Button>
      </div>
    </section>
  );
}
