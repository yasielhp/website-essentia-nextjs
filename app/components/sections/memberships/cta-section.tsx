"use client";

import { useRef, useEffect } from "react";
import Link from "next/link";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useTranslations } from "next-intl";
import { Button } from "@components/ui/button";

gsap.registerPlugin(ScrollTrigger);

export default function CtaSection() {
  const t = useTranslations("memberships.cta");
  const sectionRef = useRef<HTMLElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const section = sectionRef.current;
    const inner = innerRef.current;
    const body = bodyRef.current;
    if (!section || !inner || !body) return;

    const ctx = gsap.context(() => {
      const children = Array.from(body.children) as HTMLElement[];
      const mm = gsap.matchMedia();

      mm.add("(min-width: 768px)", () => {
        gsap.set(children, { opacity: 0, y: 40 });
        const tl = gsap.timeline({
          scrollTrigger: {
            trigger: section,
            start: "top top",
            end: "bottom bottom",
            scrub: 0.6,
            pin: inner,
          },
        });
        tl.to(children, {
          opacity: 1,
          y: 0,
          stagger: 0.15,
          duration: 0.35,
          ease: "power3.out",
        });
      });

      mm.add("(max-width: 767px)", () => {
        children.forEach((child) => {
          gsap.fromTo(
            child,
            { opacity: 0, y: 40, scale: 0.97 },
            {
              opacity: 1,
              y: 0,
              scale: 1,
              ease: "none",
              scrollTrigger: {
                trigger: child,
                start: "top 88%",
                end: "top 35%",
                scrub: 0.7,
              },
            },
          );
        });
      });
    }, section);

    return () => ctx.revert();
  }, []);

  return (
    <section ref={sectionRef} className="bg-petroleum-700 md:h-[220vh]">
      <div ref={innerRef} className="overflow-hidden md:h-screen">
        <div className="mx-auto flex max-w-2xl flex-col items-center px-5 pt-24 pb-16 text-center md:h-full md:justify-center md:py-20">
          <div
            ref={bodyRef}
            className="flex w-full flex-col items-center gap-6"
          >
            <h2 className="font-display text-sand-50 text-3xl text-balance md:text-4xl">
              {t("heading")}
            </h2>
            <p className="text-sand-500 max-w-md leading-relaxed">
              {t("body")}
            </p>
            <div className="flex w-full flex-col items-center justify-center gap-3 sm:flex-row">
              <Button
                variant="white"
                size="md"
                onClick={() => {
                  const el = document.getElementById("tiers");
                  if (el) {
                    const top = el.getBoundingClientRect().top + window.scrollY;
                    window.scrollTo({ top, behavior: "smooth" });
                    window.dispatchEvent(new CustomEvent("reveal-tiers"));
                  }
                }}
                className="w-full sm:w-auto"
              >
                {t("ctaPrimary")}
              </Button>
              <Button
                variant="outline-white"
                size="md"
                href="/contact"
                className="w-full sm:w-auto"
              >
                {t("ctaSecondary")}
              </Button>
            </div>
            <Link
              href="/sign-in"
              className="text-sand-500 hover:text-sand-50 text-sm underline underline-offset-4 transition-colors"
            >
              {t("alreadyMember")}
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
