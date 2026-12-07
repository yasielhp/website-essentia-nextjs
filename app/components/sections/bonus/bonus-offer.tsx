"use client";

import { useLocale, useTranslations } from "next-intl";
import { bonusCheckoutHref, type BonusFamily } from "@/lib/bonuses/routes";
import { Button } from "@/components/ui/button";
import { formatPrice, type SupportedLocale } from "@/utils/format";
import type { PublicBonusPlan } from "@/types/bonus";

/**
 * The bonuses on sale for a treatment, on the page of that treatment.
 *
 * It renders nothing at all when there are none: a page without bonuses must
 * look exactly as it did before.
 */
export function BonusOffer({
  plans,
  family,
  slug,
  intro,
}: {
  /** The active bonuses of the treatment, read once by the page. */
  plans: PublicBonusPlan[];
  /** Which kind of treatment page this is; it decides where a bonus is paid. */
  family: BonusFamily;
  /** The treatment's slug, the middle of its payment URL. */
  slug: string;
  /**
   * The sentence under the heading, for a page that has its own (the Método
   * Essentia's). Left out, it is the common one, `bonus.offer.intro`.
   */
  intro?: string;
}) {
  const t = useTranslations("bonus.offer");
  const locale = useLocale() as SupportedLocale;

  if (plans.length === 0) return null;

  return (
    <section id="bonuses" className="bg-sand-100">
      <div className="mx-auto flex max-w-4xl flex-col gap-8 px-5 py-16 md:py-20">
        <div className="flex max-w-2xl flex-col gap-3">
          <h2 className="font-display text-petroleum-700 text-3xl md:text-4xl">
            {t("heading")}
          </h2>
          <p className="text-petroleum-500 leading-relaxed">
            {intro ?? t("intro")}
          </p>
        </div>

        <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {plans.map((plan) => (
            <li
              key={plan.id}
              className="flex flex-col gap-5 rounded-2xl bg-white p-6"
            >
              <div className="flex flex-col gap-1">
                <p className="font-display text-petroleum-700 text-3xl">
                  {t("sessions", { sessions: plan.sessions })}
                </p>
                <p className="text-petroleum-700 text-lg font-medium">
                  {t("perSession", {
                    price: formatPrice(plan.priceEur / plan.sessions, locale),
                  })}
                </p>
              </div>
              <div className="border-sand-100 flex flex-col gap-1 border-t pt-4">
                <p className="text-petroleum-500 text-sm">
                  {t("total", { price: formatPrice(plan.priceEur, locale) })}
                </p>
                <p className="text-petroleum-400 text-xs">
                  {t("validity", { days: plan.validityDays })}
                </p>
              </div>
              <Button
                variant="solid"
                size="md"
                // Localized, so Spanish visitors land on /es/bienestar/…/bonus/checkout/…
                href={bonusCheckoutHref(locale, family, slug, plan.id)}
                className="mt-auto w-full"
              >
                {t("buy")}
              </Button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
