"use client";

import { useEffect, useRef } from "react";
import gsap from "gsap";
import { useTranslations } from "next-intl";
import { Button } from "@components/ui/button";
import { BonusOffer } from "@/components/sections/bonus/bonus-offer";
import { useBonusPlans } from "@/components/sections/bonus/use-bonus-plans";
import { GiftButton } from "@/components/gifts/gift-button";
import { ServiceFaq, type FaqItem } from "@/components/sections/service-faq";
import type { GiftButtonProps } from "@/components/gifts/gift-props";
import type { BonusFamily } from "@/lib/bonuses/routes";
import type { PublicBonusPlan } from "@/types/bonus";

/**
 * What the page of the Método Essentia's treatment is handed. The same props as
 * the common treatment view (`ServiceDetailView`), so the page can choose
 * between the two with one element: its booking address, its way back, and the
 * line under the title that the page made on the server from the session type.
 */
export type MethodViewProps = {
  /** The treatment: its id (the key of its texts) and its name. */
  service: { id: string; title: string };
  /**
   * Where the booking button points, `null` while the service cannot be booked
   * from the website (switched off in Settings, read on the server): no
   * booking button, a line where the main one was, and no voucher on offer.
   */
  bookingHref: string | null;
  /** Back to the list the treatment belongs to. Kept for parity; unused. */
  backHref?: string;
  /** Which kind of treatment page this is: where a voucher is paid. */
  bonusFamily?: BonusFamily;
  /**
   * The line under the title, made on the server (`cardMeta`): how long it
   * lasts and what it costs, read from the session type, never written here.
   */
  metaLine?: string;
  /**
   * The gift button («Regalar tratamiento»), worked out by the page on the
   * SERVER (`giftButtonProps`) because the switch it follows reads an
   * environment variable the browser does not have. Absent, or
   * `giftsShown: false`, draws nothing.
   */
  gift?: GiftButtonProps;
  /** The treatment's questions, as the page resolved them (`treatmentFaqs`). */
  faqs?: FaqItem[];
};

/** The three attributes of the method, by their position in the messages. */
const ATTRIBUTES = [0, 1, 2] as const;

const scrollToId = (id: string) => {
  const el = document.getElementById(id);
  if (el) {
    const top = el.getBoundingClientRect().top + window.scrollY - 80;
    window.scrollTo({ top, behavior: "smooth" });
  }
};

/**
 * The page's composition, drawn from what it is given: the vouchers are read by
 * `MethodTreatmentView` and handed in, so the page can be drawn without a read.
 */
export function MethodTreatmentContent({
  service,
  bookingHref,
  bonusFamily,
  metaLine,
  gift,
  faqs,
  plans,
}: MethodViewProps & { plans: PublicBonusPlan[] }) {
  const t = useTranslations("method.treatment");
  const tDetail = useTranslations("wellness.treatments.serviceDetail");
  const tBonus = useTranslations("bonus.offer");
  const tCommon = useTranslations("common");
  const heroRef = useRef<HTMLDivElement>(null);
  // A service that cannot be booked from the website sells no voucher on it
  // either: no offer at the bottom and no button to it.
  const family = bookingHref ? bonusFamily : undefined;
  const hasBonuses = Boolean(family) && plans.length > 0;

  useEffect(() => {
    const hero = heroRef.current;
    if (!hero) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ctx = gsap.context(() => {
      gsap.from(Array.from(hero.children), {
        opacity: 0,
        y: 25,
        stagger: 0.12,
        duration: 0.8,
        ease: "power3.out",
        delay: 0.1,
      });
    });
    return () => ctx.revert();
  }, []);

  return (
    <>
      {/* ── 1. The header: petroleum green, centred ───────────────── */}
      <section className="bg-petroleum-700">
        <div
          ref={heroRef}
          className="mx-auto flex max-w-3xl flex-col items-center px-5 pt-36 pb-20 text-center md:pt-56 md:pb-28"
        >
          <p className="text-sand-500 text-sm tracking-[0.2em] uppercase">
            {t("eyebrow")}
          </p>
          <h1 className="font-display text-sand-50 mt-5 text-4xl leading-tight tracking-tight text-balance md:text-6xl">
            {tDetail(`${service.id}.title`)}
          </h1>
          {/* Length and price, read from the session type: never typed. */}
          {metaLine && (
            <p className="text-sand-100 mt-5 text-sm tracking-[0.2em] uppercase">
              {metaLine}
            </p>
          )}
          <p className="text-sand-500 mx-auto mt-6 max-w-xl leading-relaxed text-balance">
            {t("description")}
          </p>
          {/* Where the main call to book was, while it cannot be booked online. */}
          {!bookingHref && (
            <p role="note" className="text-sand-100 mt-10 text-sm">
              {tCommon("noOnlineBooking")}
            </p>
          )}
          <div
            className={`${bookingHref ? "mt-10" : "mt-4"} flex flex-col items-center justify-center gap-3 sm:flex-row sm:flex-wrap`}
          >
            {bookingHref && (
              <Button
                variant="white"
                size="md"
                href={bookingHref}
                className="w-full sm:w-auto"
              >
                {tDetail("bookSession")}
              </Button>
            )}
            {hasBonuses && (
              <Button
                variant="outline-white"
                size="md"
                onClick={() => scrollToId("bonuses")}
                className="w-full sm:w-auto"
              >
                {tBonus("heading")}
              </Button>
            )}
            {gift && (
              <GiftButton
                giftsShown={gift.giftsShown}
                choice={gift.choice}
                experience={gift.experience}
                variant="outline-white"
                className="w-full sm:w-auto"
              />
            )}
          </div>
        </div>
      </section>

      {/* ── 2. «Nuestra metodología» ───────────────────────────────── */}
      <section id="methodology" className="bg-sand-50">
        <div className="mx-auto max-w-4xl px-5 pt-20 pb-16 md:py-20">
          <h2 className="font-display text-petroleum-700 text-3xl md:text-4xl">
            {t("methodology.heading")}
          </h2>
          <p className="text-petroleum-500 mt-6 leading-relaxed">
            {t("methodology.body")}
          </p>
        </div>
      </section>

      {/* ── 3. The quote: beige, centred ───────────────────────────── */}
      <section className="bg-sand-100">
        <blockquote className="mx-auto flex max-w-3xl flex-col gap-2 px-5 py-16 text-center md:py-20">
          <p className="font-display text-petroleum-700 text-2xl text-balance md:text-4xl">
            {t("quote.origin")}
          </p>
          <p className="font-display text-petroleum-500 text-2xl text-balance md:text-4xl">
            {t("quote.evolution")}
          </p>
        </blockquote>
      </section>

      {/* ── 4 to 6. The attributes, the body as a whole, the note ──── */}
      <section className="bg-sand-50">
        <div className="mx-auto flex max-w-4xl flex-col gap-16 px-5 pt-20 pb-16 md:py-20">
          <ul className="grid grid-cols-1 gap-5 md:grid-cols-3">
            {ATTRIBUTES.map((i) => (
              <li key={i} className="bg-sand-100 rounded-2xl p-6">
                <h3 className="text-petroleum-700 font-medium">
                  {t(`attributes.${i}.title`)}
                </h3>
                <p className="text-petroleum-500 mt-2 text-sm leading-relaxed">
                  {t(`attributes.${i}.description`)}
                </p>
              </li>
            ))}
          </ul>

          <div>
            <h2 className="font-display text-petroleum-700 text-3xl md:text-4xl">
              {t("wholeBody.heading")}
            </h2>
            <p className="text-petroleum-500 mt-6 leading-relaxed">
              {t("wholeBody.body")}
            </p>
          </div>

          <div>
            <h2 className="font-display text-petroleum-700 text-3xl md:text-4xl">
              {t("knowledge.heading")}
            </h2>
            <p className="text-petroleum-500 mt-6 leading-relaxed">
              {t("knowledge.body")}
            </p>
          </div>

          <p
            role="note"
            className="border-petroleum-100 text-petroleum-400 border-t pt-6 text-sm leading-relaxed"
          >
            {t("note")}
          </p>
        </div>
      </section>

      {/*
        ── 7. The questions ─────────────────────────────────────────
        This page has no closing call: they stand before the vouchers, the
        last thing that invites to book.
      */}
      {faqs && <ServiceFaq faqs={faqs} />}

      {/* ── 8. The vouchers, with the new introduction ─────────────── */}
      {family && (
        <BonusOffer
          plans={plans}
          family={family}
          slug={service.id}
          intro={t("bonusIntro")}
        />
      )}
    </>
  );
}

/**
 * The page of the Método Essentia's treatment, the one with a composition of
 * its own (every other treatment keeps `ServiceDetailView`). Reads the
 * vouchers of the treatment after the page opens, as the common view does.
 */
export function MethodTreatmentView(props: MethodViewProps) {
  const plans = useBonusPlans(
    props.service.title,
    Boolean(props.bookingHref && props.bonusFamily),
  );
  return <MethodTreatmentContent {...props} plans={plans} />;
}
