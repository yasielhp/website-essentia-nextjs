"use client";

import { useRef, useEffect } from "react";
import gsap from "gsap";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { Button } from "@components/ui/button";
import type { Principle, TeamMember } from "@data/about-data";

// No ScrollTrigger on this page: the story is long-form copy and the
// scroll-driven reveals (including the pinned sections) got in the way of
// reading it. Only the hero keeps its entrance animation.

// ─── Hero ─────────────────────────────────────────────────────

function AboutHero() {
  const t = useTranslations("about.hero");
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
        src="/images/home/bento-img-3-v3-1920x1080.webp"
        alt={t("imageAlt")}
        fill
        priority
        sizes="100vw"
        className="object-cover"
      />
      <div
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(to bottom, rgb(9 33 33 / 0.55), rgb(9 33 33 / 0.78))",
        }}
      />
      <div ref={heroRef} className="relative mx-auto max-w-3xl">
        <h1 className="font-display text-sand-50 text-5xl leading-tight tracking-tight text-balance md:text-7xl">
          {t("headingLine1")}
          <br />
          {t("headingLine2")}
        </h1>
        <p className="text-sand-500 mx-auto mt-6 max-w-xl leading-relaxed text-balance">
          {t("body")}
        </p>
        <div className="mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Button
            variant="white"
            size="md"
            href="/contact"
            className="w-full sm:w-auto"
          >
            {t("talkCta")}
          </Button>
        </div>
      </div>
    </section>
  );
}

// ─── Story ────────────────────────────────────────────────────

function StorySection() {
  const t = useTranslations("about.story");

  return (
    <section className="bg-sand-50">
      <div className="mx-auto flex max-w-4xl flex-col px-5 pt-24 pb-16 md:py-20">
        <div className="flex flex-col gap-6">
          {/* Opening — text beside the founders' photo */}
          <div className="grid grid-cols-1 items-start gap-12 md:grid-cols-2 md:gap-20">
            <div className="flex flex-col gap-6">
              <h2 className="font-display text-petroleum-700 text-3xl md:text-4xl">
                {t("heading")}
              </h2>
              <p className="text-petroleum-500 leading-relaxed">{t("p1")}</p>
              {/* Split on blank lines: this one grew into three paragraphs. */}
              {t("p2")
                .split(/\n{2,}/)
                .map((paragraph) => (
                  <p
                    key={paragraph}
                    className="text-petroleum-500 leading-relaxed"
                  >
                    {paragraph}
                  </p>
                ))}
            </div>

            <div className="flex flex-col gap-6">
              <div className="relative h-64 overflow-hidden rounded-2xl md:h-80">
                <Image
                  src="/images/home/about-teaser-1600x1120.webp"
                  alt={t("imageAlt")}
                  fill
                  sizes="(max-width: 767px) 100vw, 50vw"
                  className="object-cover"
                />
              </div>
              <div className="grid grid-cols-3 gap-4">
                {[
                  { value: "2025", label: t("stats.founded") },
                  { value: "2", label: t("stats.founders") },
                  { value: "Tenerife", label: t("stats.location") },
                ].map((stat) => (
                  <div key={stat.label} className="flex flex-col gap-1">
                    <p className="font-display text-petroleum-700 text-2xl">
                      {stat.value}
                    </p>
                    <p className="text-petroleum-400 text-xs">{stat.label}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* The rest of the story, full width under the photo */}
          <div className="flex flex-col gap-6">
            {(["p4", "p5"] as const).map((key) => (
              <p key={key} className="text-petroleum-500 leading-relaxed">
                {t(key)}
              </p>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

// ─── Principles ───────────────────────────────────────────────

function PrinciplesSection() {
  const t = useTranslations("about.principles");
  // The principles used to live in `about-data.ts`, hardcoded in English, so
  // the Spanish page showed English copy. They are translated content.
  //
  // `t.raw` is untyped and returns undefined for a missing key, which used to
  // take the whole page down with "principles.map is not a function".
  const raw = t.raw("items");
  const principles: Principle[] = Array.isArray(raw) ? raw : [];

  return (
    <section className="bg-petroleum-700">
      <div className="mx-auto flex max-w-4xl flex-col px-5 pt-24 pb-16 md:py-20">
        <div className="flex flex-col gap-12 md:gap-16">
          <div className="md:max-w-lg">
            <h2 className="font-display text-sand-50 text-3xl md:text-4xl">
              {t("heading")}
            </h2>
            <p className="text-sand-500 mt-4 leading-relaxed">{t("body")}</p>
          </div>
          <div className="grid grid-cols-1 gap-8 md:grid-cols-3">
            {principles.map((p) => (
              <div key={p.number}>
                <span className="font-display text-petroleum-500 text-5xl">
                  {p.number}
                </span>
                <h3 className="text-sand-100 mt-3 text-lg font-medium">
                  {p.title}
                </h3>
                <p className="text-sand-500 mt-2 text-sm leading-relaxed">
                  {p.description}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

// ─── Team ─────────────────────────────────────────────────────

function TeamSection() {
  const t = useTranslations("about.team");
  const raw = t.raw("members");
  const team: TeamMember[] = Array.isArray(raw) ? raw : [];

  return (
    <section className="bg-sand-50">
      <div className="mx-auto max-w-4xl px-5 pt-24 pb-20">
        <div className="mb-12 md:max-w-lg">
          <h2 className="font-display text-petroleum-700 text-3xl md:text-4xl">
            {t("heading")}
          </h2>
          <p className="text-petroleum-400 mt-4 leading-relaxed">{t("body")}</p>
        </div>

        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 md:grid-cols-3">
          {team.map((member) => (
            <div
              key={member.name}
              className="bg-sand-100 flex flex-col rounded-2xl p-6"
            >
              <p className="text-petroleum-700 leading-snug font-medium">
                {member.name}
              </p>
              <p className="text-petroleum-500 mt-0.5 text-sm font-medium">
                {member.role}
              </p>
              <p className="text-petroleum-400 mt-2 text-xs leading-snug">
                {member.area}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

// ─── CTA ──────────────────────────────────────────────────────

function CtaSection() {
  const t = useTranslations("about.cta");

  return (
    <section className="bg-petroleum-700">
      <div className="mx-auto flex max-w-2xl flex-col items-center px-5 pt-24 pb-16 text-center md:py-20">
        <div className="flex w-full flex-col items-center gap-6">
          <h2 className="font-display text-sand-50 text-3xl text-balance md:text-4xl">
            {t("heading")}
          </h2>
          <div className="flex max-w-md flex-col gap-2">
            <p className="text-sand-500 leading-relaxed">{t("body")}</p>
            <p className="text-sand-500 leading-relaxed">{t("body2")}</p>
          </div>
          <div className="flex w-full flex-col items-center gap-3 sm:flex-row sm:justify-center">
            <Button
              variant="white"
              size="md"
              href="/contact"
              className="w-full sm:w-auto"
            >
              {t("talkCta")}
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}

// ─── Page ─────────────────────────────────────────────────────

export default function AboutSection() {
  return (
    <>
      <AboutHero />
      <StorySection />
      <PrinciplesSection />
      <TeamSection />
      <CtaSection />
    </>
  );
}
