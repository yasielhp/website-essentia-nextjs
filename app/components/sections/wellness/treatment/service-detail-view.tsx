"use client";

import { useRef, useEffect } from "react";
import Image from "next/image";
import gsap from "gsap";
import { useTranslations } from "next-intl";
import { Button } from "@components/ui/button";
import { BonusOffer } from "@/components/sections/bonus/bonus-offer";
import { useBonusPlans } from "@/components/sections/bonus/use-bonus-plans";
import { GiftButton } from "@/components/gifts/gift-button";
import { ServiceFaq, type FaqItem } from "@/components/sections/service-faq";
import type { GiftButtonProps } from "@/components/gifts/gift-props";
import type { BonusFamily } from "@/lib/bonuses/routes";
import type {
  FacialTreatment,
  IvProtocol,
  ManualTherapyTreatment,
} from "@/data/services-data";

/** Any of the three families can drive this view. */
type DetailService = ManualTherapyTreatment | FacialTreatment | IvProtocol;

type DetailProps = {
  service: DetailService;
  /**
   * Where the booking buttons point — the families differ. `null` while the
   * service cannot be booked from the website (switched off in Settings: the
   * page reads it on the server, `publicServiceState`): there is then no
   * booking button anywhere on the page, a line where the main one was says
   * that online booking is not available right now, and no voucher is offered
   * (its checkout answers 404 while the service is not bookable online).
   */
  bookingHref: string | null;
  /** Back to the list this treatment belongs to. */
  backHref: string;
  /**
   * Set by the families whose pages can take a bonus payment; the others show
   * no bonus offer, because there would be nowhere to pay it.
   */
  bonusFamily?: BonusFamily;
  /**
   * The line under the title: how long it lasts and what it costs, as text
   * the page made on the server from the session type (`cardMeta`), so the
   * price is on the first screen and in the HTML. Empty, or left out, for a
   * treatment with nothing to say there.
   */
  metaLine?: string;
  /**
   * The gift button («Regalar tratamiento»), worked out by the page on the
   * SERVER (`giftButtonProps`) because the switch it follows reads an
   * environment variable the browser does not have. Left out, or
   * `giftsShown: false`, draws nothing.
   */
  gift?: GiftButtonProps;
  /**
   * The treatment's questions, resolved by the page on the server
   * (`treatmentFaqs`): the same list its FAQPage schema is made from. They
   * stand right before the closing call.
   */
  faqs?: FaqItem[];
};

// ─── Hero ─────────────────────────────────────────────────────

function ServiceHero({
  service,
  bookingHref,
  hasBonuses,
  metaLine,
  gift,
}: DetailProps & { hasBonuses: boolean }) {
  const t = useTranslations("wellness.treatments.serviceDetail");
  const tBonus = useTranslations("bonus.offer");
  const tCommon = useTranslations("common");
  const heroRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const ctx = gsap.context(() => {
      if (heroRef.current) {
        gsap.from(Array.from(heroRef.current.children), {
          opacity: 0,
          y: 25,
          stagger: 0.12,
          duration: 0.8,
          ease: "power3.out",
          delay: 0.1,
        });
      }
    });
    return () => ctx.revert();
  }, []);

  return (
    <section className="relative flex min-h-dvh flex-col items-center justify-center px-5 text-center">
      <Image
        src={service.image}
        alt={service.title}
        fill
        priority
        sizes="100vw"
        className="object-cover"
      />
      <div
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(to bottom, rgb(9 33 33 / 0.45), rgb(9 33 33 / 0.82))",
        }}
      />
      <div ref={heroRef} className="relative mx-auto max-w-3xl">
        <h1 className="font-display text-sand-50 text-5xl leading-tight tracking-tight text-balance md:text-7xl">
          {t(`${service.id}.title`)}
        </h1>
        {/* Length and price, as on the treatment's card: on the first screen
            rather than only in the list and in the booking form. */}
        {metaLine && (
          <p className="text-sand-100 mt-5 text-sm tracking-[0.2em] uppercase">
            {metaLine}
          </p>
        )}
        <p className="text-sand-500 mx-auto mt-6 max-w-xl leading-relaxed text-balance">
          {t(`${service.id}.description`)}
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
              {t("bookSession")}
            </Button>
          )}
          {/* Only the treatments with bonuses have a button to them. */}
          {hasBonuses && (
            <Button
              variant="outline-white"
              size="md"
              onClick={() => {
                const el = document.getElementById("bonuses");
                if (el) {
                  const top =
                    el.getBoundingClientRect().top + window.scrollY - 80;
                  window.scrollTo({ top, behavior: "smooth" });
                }
              }}
              className="w-full sm:w-auto"
            >
              {tBonus("heading")}
            </Button>
          )}
          {/* The second call of every treatment that can be given (the
              owner's, 2026-12-25: it took the place of «Más información»). */}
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
  );
}

// ─── Details ──────────────────────────────────────────────────

function ServiceDetails({ service }: DetailProps) {
  const t = useTranslations("wellness.treatments.serviceDetail");
  return (
    <section id="details" className="bg-sand-50">
      <div className="overflow-hidden">
        <div className="mx-auto flex max-w-4xl flex-col px-5 pt-24 pb-16 md:py-20">
          <div className="flex flex-col gap-12">
            {/* Body text */}
            <div>
              <h2 className="font-display text-petroleum-700 text-3xl md:text-4xl">
                {/* Optional: a treatment presented as something else (an
                    experience) says so in its own heading. */}
                {t.has(`${service.id}.aboutHeading`)
                  ? t(`${service.id}.aboutHeading`)
                  : t("aboutHeading")}
              </h2>
              {/* Paragraphs are separated by a blank line in the message */}
              <div className="mt-6 flex flex-col gap-4">
                {(t.has(`${service.id}.body`)
                  ? t(`${service.id}.body`)
                  : t(`${service.id}.description`)
                )
                  .split(/\n{2,}/)
                  .map((paragraph) => (
                    <p
                      key={paragraph}
                      className="text-petroleum-500 leading-relaxed"
                    >
                      {paragraph}
                    </p>
                  ))}
                {/* Optional: a closing line the treatment's text ends on, set
                    apart in bold. `font-medium` is the heaviest weight the
                    site loads, so a heavier one would be drawn by the browser. */}
                {t.has(`${service.id}.closing`) && (
                  <p className="text-petroleum-700 leading-relaxed">
                    <strong className="font-medium">
                      {t(`${service.id}.closing`)}
                    </strong>
                  </p>
                )}
              </div>
            </div>

            {/* Highlights grid, under a heading of its own where they are
                the stages of one session rather than three qualities. */}
            {t.has(`${service.id}.highlightsHeading`) && (
              <h2 className="font-display text-petroleum-700 -mb-4 text-2xl md:text-3xl">
                {t(`${service.id}.highlightsHeading`)}
              </h2>
            )}
            <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
              {(service.highlights ?? []).map((_, i) => {
                // The position is the translation key, so the resolved title
                // is what identifies the card across renders.
                const title = t(`${service.id}.highlights.${i}.title`);
                return (
                  <div key={title} className="bg-sand-100 rounded-2xl p-6">
                    <h3 className="text-petroleum-700 font-medium">{title}</h3>
                    <p className="text-petroleum-500 mt-2 text-sm leading-relaxed">
                      {t(`${service.id}.highlights.${i}.description`)}
                    </p>
                  </div>
                );
              })}
            </div>

            {/* Optional: the line that signs the treatment. */}
            {t.has(`${service.id}.seal.text`) && (
              <p className="text-petroleum-500 text-center text-sm leading-relaxed text-balance">
                <strong className="text-petroleum-700 font-medium">
                  {t(`${service.id}.seal.label`)}:
                </strong>{" "}
                {t(`${service.id}.seal.text`)}
              </p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

// ─── CTA ──────────────────────────────────────────────────────

function ServiceCta({ service, bookingHref, backHref }: DetailProps) {
  const t = useTranslations("wellness.treatments.serviceDetail");
  const tCommon = useTranslations("common");
  return (
    <section className="bg-sand-50">
      <div className="overflow-hidden">
        <div className="mx-auto flex max-w-2xl flex-col items-center px-5 pt-24 pb-16 text-center md:py-20">
          <div className="flex w-full flex-col items-center gap-6">
            <h2 className="font-display text-petroleum-700 text-3xl text-balance md:text-4xl">
              {t("ctaHeading")}
            </h2>
            {/* The line invites to book online: while that cannot be done it
                says so instead, and the way back to the list is what is left. */}
            <p className="text-petroleum-500 max-w-md leading-relaxed">
              {bookingHref
                ? t("ctaBody", { service: t(`${service.id}.title`) })
                : tCommon("noOnlineBooking")}
            </p>
            <div className="flex w-full flex-col items-center gap-3 sm:flex-row sm:justify-center">
              {bookingHref && (
                <Button
                  variant="solid"
                  size="md"
                  href={bookingHref}
                  className="w-full sm:w-auto"
                >
                  {t("bookSession")}
                </Button>
              )}
              <Button
                variant={bookingHref ? "outline" : "solid"}
                size="md"
                href={backHref}
                className="w-full sm:w-auto"
              >
                {t("viewAll")}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

// ─── Page view ────────────────────────────────────────────────

export function ServiceDetailView({
  service,
  bookingHref,
  backHref,
  bonusFamily,
  metaLine,
  gift,
  faqs,
}: DetailProps) {
  // A service that cannot be booked from the website sells no voucher on it
  // either: the plans are not even read, so neither the hero's button nor the
  // offer at the bottom shows one.
  const family = bookingHref ? bonusFamily : undefined;
  // One read feeds the hero's button and the offer at the bottom.
  const plans = useBonusPlans(service.title, Boolean(family));
  return (
    <>
      <ServiceHero
        service={service}
        bookingHref={bookingHref}
        backHref={backHref}
        hasBonuses={plans.length > 0}
        metaLine={metaLine}
        gift={gift}
      />
      <ServiceDetails
        service={service}
        bookingHref={bookingHref}
        backHref={backHref}
      />
      {/* The bonuses; nothing at all if the treatment has none. */}
      {family && <BonusOffer plans={plans} family={family} slug={service.id} />}
      {faqs && <ServiceFaq faqs={faqs} />}
      <ServiceCta
        service={service}
        bookingHref={bookingHref}
        backHref={backHref}
      />
    </>
  );
}
