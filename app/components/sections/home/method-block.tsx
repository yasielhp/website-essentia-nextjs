"use client";

import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { Button } from "@components/ui/button";
import { useServiceStates } from "@/components/service-states";
import { MethodVideo } from "@/components/sections/method/method-video";
import { METHOD_TREATMENT_HREF } from "@/constants/method";
import { isShown } from "@/lib/services/state";

gsap.registerPlugin(ScrollTrigger);

/**
 * «Nuestra metodología»: the home page's block for the Método Essentia, before
 * the catalogue. Petroleum green, centred, with a slot for the method's video
 * (the centre's photo until there is one: `METHOD_VIDEO_VIMEO_ID`) and a button
 * to the method's treatment.
 *
 * It draws nothing when the button would lead to a 404: the Manual Therapies
 * service is off the site (read from the layout's service states, as the menus
 * do) or, for the treatment's own switch, which only the server reads, when the
 * page that mounts the block passes `hidden` (`isTreatmentHidden`).
 */
export default function MethodBlock({ hidden = false }: { hidden?: boolean }) {
  const t = useTranslations("method.block");
  const states = useServiceStates();
  const sectionRef = useRef<HTMLElement>(null);
  const offSite = hidden || !isShown(states["manual-therapies"]);

  useEffect(() => {
    const section = sectionRef.current;
    if (!section || offSite) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const ctx = gsap.context(() => {
      gsap.from(Array.from(section.querySelectorAll("[data-reveal]")), {
        opacity: 0,
        y: 30,
        duration: 0.7,
        ease: "power3.out",
        stagger: 0.1,
        scrollTrigger: { trigger: section, start: "top 75%", once: true },
      });
    }, section);

    return () => ctx.revert();
  }, [offSite]);

  if (offSite) return null;

  return (
    <section
      ref={sectionRef}
      aria-labelledby="method-block-heading"
      className="bg-petroleum-700 text-sand-50"
    >
      <div className="mx-auto flex max-w-4xl flex-col items-center gap-6 px-5 py-20 text-center md:py-28">
        <p
          data-reveal
          className="text-sand-500 text-sm tracking-[0.2em] uppercase"
        >
          {t("eyebrow")}
        </p>
        <div data-reveal className="flex flex-col items-center gap-3">
          {/* «en negrita»: `font-medium` is the heaviest weight the site
              loads, so a heavier one would be drawn by the browser. */}
          <h2
            id="method-block-heading"
            className="font-display text-sand-50 text-4xl text-balance md:text-6xl"
          >
            <strong className="font-medium">{t("title")}</strong>
          </h2>
          <p className="font-display text-sand-100 text-2xl text-balance md:text-3xl">
            {t("subtitle")}
          </p>
        </div>
        <p
          data-reveal
          className="text-sand-500 max-w-2xl leading-relaxed text-pretty"
        >
          {t("body")}
        </p>
        <div data-reveal className="mt-2 w-full max-w-3xl">
          <MethodVideo />
        </div>
        <div data-reveal className="mt-2 w-full sm:w-auto">
          <Button
            variant="white"
            size="lg"
            href={METHOD_TREATMENT_HREF}
            className="w-full sm:w-auto"
          >
            {t("cta")}
          </Button>
        </div>
      </div>
    </section>
  );
}
