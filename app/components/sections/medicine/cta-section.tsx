"use client";

import { useTranslations } from "next-intl";
import { Button } from "@components/ui/button";
import { useServiceStates } from "@/components/service-states";
import { isOffered } from "@/lib/services/state";

/**
 * The page's closing call: book a session, or talk to us first. Memberships
 * are not on sale (the owner, 2026-11-24), so it no longer sends anyone there.
 *
 * The session it books is IV therapy, the one service of Medicine. While that
 * cannot be booked from the website (switched off in Settings: «Se puede
 * reservar» or «Se ve en la web»), the booking link is gone, the line that
 * invited to book online says that it cannot be done right now, and talking
 * to the centre is what is left.
 */
export default function CtaSection() {
  const t = useTranslations("medicine.cta");
  const tCommon = useTranslations("common");
  const bookable = isOffered(useServiceStates()["intravenous-therapy"]);

  return (
    <section className="bg-petroleum-700">
      <div className="overflow-hidden">
        <div className="mx-auto flex max-w-2xl flex-col items-center px-5 pt-24 pb-16 text-center md:py-20">
          <div className="flex w-full flex-col items-center gap-6">
            <h2 className="font-display text-sand-50 text-3xl text-balance md:text-4xl">
              {t("heading")}
            </h2>
            <p className="text-sand-500 max-w-md leading-relaxed">
              {bookable ? t("body") : tCommon("noOnlineBooking")}
            </p>
            <div className="flex w-full flex-col items-center justify-center gap-3 sm:flex-row">
              {bookable && (
                <Button
                  variant="white"
                  size="md"
                  href="/booking?service=intravenous-therapy"
                  className="w-full sm:w-auto"
                >
                  {t("ctaBook")}
                </Button>
              )}
              <Button
                variant={bookable ? "outline-white" : "white"}
                size="md"
                href="/contact"
                className="w-full sm:w-auto"
              >
                {t("ctaContact")}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
