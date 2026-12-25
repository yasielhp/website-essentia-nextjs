"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { CalendarX, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getPathname } from "../../../../../../i18n/navigation";
import {
  formatBookingDate,
  formatPrice,
  type SupportedLocale,
} from "@/utils/format";
import {
  fetchCancellableBooking,
  cancelBookingByToken,
} from "@/actions/booking-cancellation";
import type { CancellableBooking } from "@/types/booking";
import { serviceLocaleOf, serviceNameIn } from "@/lib/services/service-name";

type Screen = "loading" | "confirm" | "done" | "late" | "already" | "missing";

export function CancelContent() {
  const t = useTranslations("booking.cancel");
  const locale = useLocale();
  const token = useSearchParams().get("token") ?? "";

  const [booking, setBooking] = useState<CancellableBooking | null>(null);
  const [screen, setScreen] = useState<Screen>("loading");
  const [working, setWorking] = useState(false);
  // What the cancellation left owed back, as the server decided it.
  const [refundEur, setRefundEur] = useState<number | null>(null);
  // A session drawn from a bonus that went back to it.
  const [bonusReturned, setBonusReturned] = useState(false);
  const [giftReturned, setGiftReturned] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (token ? fetchCancellableBooking(token) : Promise.resolve(null)).then(
      (result) => {
        if (cancelled) return;
        setBooking(result);
        setScreen(
          !result
            ? "missing"
            : result.alreadyCancelled
              ? "already"
              : result.cancellable
                ? "confirm"
                : "late",
        );
      },
    );
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function handleCancel() {
    setWorking(true);
    try {
      const result = await cancelBookingByToken(token, locale as "en" | "es");
      setRefundEur(result.refundEur ?? null);
      setBonusReturned(result.bonusReturned === true);
      setGiftReturned(result.giftReturned === true);
      setScreen(
        result.ok
          ? "done"
          : result.reason === "too_late"
            ? "late"
            : result.reason === "already"
              ? "already"
              : "missing",
      );
    } finally {
      // Otherwise a failed call leaves the only button on the page disabled,
      // on a screen someone reached from an email to cancel an appointment.
      setWorking(false);
    }
  }

  const formattedDate = booking?.date
    ? formatBookingDate(booking.date.slice(0, 10), locale as SupportedLocale)
    : null;

  // Money back is promised only when some was paid online and the session is
  // still at least 24 hours away; the server says both.
  const price = (amount: number) =>
    formatPrice(amount, locale as SupportedLocale);
  const copy: Record<
    Exclude<Screen, "loading">,
    { title: string; body: string }
  > = {
    confirm: {
      title: t("confirm.heading"),
      body: booking?.refundEur
        ? t("confirm.bodyRefund", { amount: price(booking.refundEur) })
        : booking?.bonusSession
          ? t("confirm.bodyBonus")
          : booking?.giftSession
            ? t("confirm.bodyGift")
            : t("confirm.body"),
    },
    done: {
      title: t("done.heading"),
      body: refundEur
        ? t("done.bodyRefund", { amount: price(refundEur) })
        : bonusReturned
          ? t("done.bodyBonus")
          : giftReturned
            ? t("done.bodyGift")
            : t("done.body"),
    },
    // Inside the 24 hours a bonus session is lost: said before she calls.
    late: {
      title: t("late.heading"),
      body: booking?.bonusSession
        ? t("late.bodyBonus")
        : booking?.giftSession
          ? t("late.bodyGift")
          : t("late.body"),
    },
    already: { title: t("already.heading"), body: t("already.body") },
    missing: { title: t("missing.heading"), body: t("missing.body") },
  };

  return (
    <section className="bg-sand-50 flex min-h-dvh flex-col items-center justify-center px-5 py-24">
      <div className="w-full max-w-md">
        {screen === "loading" ? (
          <div className="bg-sand-100 mx-auto h-40 w-full animate-pulse rounded-2xl" />
        ) : (
          <>
            <div className="bg-petroleum-700 mx-auto mb-8 flex size-16 items-center justify-center rounded-full">
              {screen === "done" ? (
                <Check className="text-sand-50" size={28} strokeWidth={2.5} />
              ) : (
                <CalendarX
                  className="text-sand-50"
                  size={28}
                  strokeWidth={2.5}
                />
              )}
            </div>

            <div className="mb-8 text-center">
              <h1 className="font-display text-petroleum-700 text-3xl md:text-4xl">
                {copy[screen].title}
              </h1>
              <p className="text-petroleum-400 mt-3 leading-relaxed text-balance">
                {copy[screen].body}
              </p>
            </div>

            {/* The booking being cancelled, so nobody cancels the wrong one. */}
            {booking && screen !== "missing" && (
              <div className="border-sand-200 divide-sand-100 mb-6 divide-y rounded-2xl border bg-white">
                {[
                  [
                    t("detail.service"),
                    booking.sessionType ??
                      (serviceNameIn(serviceLocaleOf(locale), {
                        id: booking.serviceId,
                        title: booking.serviceTitle,
                      }) ||
                        null),
                  ],
                  [t("detail.date"), formattedDate],
                  [t("detail.time"), booking.time?.slice(0, 5) ?? null],
                ]
                  .filter(([, value]) => !!value)
                  .map(([label, value]) => (
                    <div
                      key={label}
                      className="flex items-center justify-between px-5 py-3.5"
                    >
                      <span className="text-petroleum-400 text-sm">
                        {label}
                      </span>
                      <span className="text-petroleum-700 text-sm font-medium">
                        {value}
                      </span>
                    </div>
                  ))}
              </div>
            )}

            <div className="flex flex-col items-center gap-3">
              {screen === "confirm" && (
                <Button
                  variant="solid"
                  size="lg"
                  onClick={() => void handleCancel()}
                  disabled={working}
                  className="w-full sm:w-auto"
                >
                  {working ? t("confirm.working") : t("confirm.action")}
                </Button>
              )}
              {/* Before cancelling, "keep my appointment" leaves with nothing
                  changed (home); after, "book another session" opens the
                  booking form. Both in the page's language. */}
              <Button
                variant="outline"
                size="md"
                href={getPathname({
                  locale: locale as "en" | "es",
                  href: screen === "confirm" ? "/" : "/booking",
                })}
                className="w-full sm:w-auto"
              >
                {screen === "confirm" ? t("keep") : t("bookAgain")}
              </Button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
