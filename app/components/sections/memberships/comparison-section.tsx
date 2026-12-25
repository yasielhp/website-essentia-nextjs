"use client";

import { useRef, useEffect, useState } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useTranslations } from "next-intl";
import { insforge } from "@/lib/insforge";
import { TierId, tierIds, pricing, featureRows } from "./data";
import { IconCheck, IconMinus } from "@/components/ui/icons";

gsap.registerPlugin(ScrollTrigger);

// ─── ComparisonCell ──────────────────────────────────────────

function ComparisonCell({ value }: { value: string | boolean }) {
  if (value === true)
    return (
      <td className="px-4 py-3 text-center">
        <span className="text-petroleum-700 inline-flex justify-center">
          <IconCheck className="mt-0.5 shrink-0" />
        </span>
      </td>
    );
  if (value === false)
    return (
      <td className="px-4 py-3 text-center">
        <span className="text-petroleum-300 inline-flex justify-center">
          <IconMinus className="mt-0.5 shrink-0 opacity-25" />
        </span>
      </td>
    );
  return (
    <td className="text-petroleum-500 px-4 py-3 text-center text-xs">
      {value}
    </td>
  );
}

// ─── ComparisonSection ───────────────────────────────────────

export default function ComparisonSection() {
  const t = useTranslations("memberships.comparison");
  const tt = useTranslations("memberships.tiers");
  const [comparisonTier, setComparisonTier] = useState<TierId>("essential");
  const [dbPrices, setDbPrices] = useState<Record<string, number>>({});

  const sectionRef = useRef<HTMLElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    async function loadPrices() {
      const { data } = await insforge.database
        .from("membership_plans")
        .select("id, price_monthly")
        .eq("active", true);
      if (!data) return;
      const prices: Record<string, number> = {};
      for (const p of data as { id: string; price_monthly: number }[]) {
        prices[p.id] = p.price_monthly;
      }
      setDbPrices(prices);
    }
    void loadPrices();
  }, []);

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
        tl.to(children[0], {
          opacity: 1,
          y: 0,
          duration: 0.25,
          ease: "power3.out",
        });
        tl.to(
          children[1],
          { opacity: 1, y: 0, duration: 0.5, ease: "power3.out" },
          "-=0.05",
        );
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

  const activeTierId = comparisonTier;

  return (
    <section ref={sectionRef} className="bg-sand-100 md:h-[320vh]">
      <div ref={innerRef} className="overflow-hidden md:h-screen">
        <div className="mx-auto flex max-w-4xl flex-col px-5 pt-24 pb-16 md:h-full md:justify-center md:pt-32 md:pb-16">
          <div ref={bodyRef} className="flex flex-col gap-10">
            {/* ── Header ── */}
            <div className="text-center">
              <h2 className="font-display text-petroleum-700 text-3xl md:text-4xl">
                {t("heading")}
              </h2>
              <p className="text-petroleum-400 mx-auto mt-4 max-w-lg leading-relaxed">
                {t("subheading")}
              </p>
            </div>

            {/* ── Content ── */}
            <div>
              {/* Desktop table */}
              <div className="border-petroleum-100 hidden overflow-x-auto rounded-2xl border md:block">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-sand-50 border-petroleum-100 border-b">
                      <th className="text-petroleum-400 w-1/2 p-4 text-left text-xs font-medium tracking-wider uppercase">
                        {t("feature")}
                      </th>
                      {tierIds.map((id) => (
                        <th
                          key={id}
                          className="text-petroleum-700 font-display p-4 text-center text-base font-normal"
                        >
                          {tt(`${id}.name`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="bg-sand-50/80 border-petroleum-100 border-b">
                      <td className="text-petroleum-400 px-4 py-3 text-xs font-medium tracking-wider uppercase">
                        {t("monthlyPrice")}
                      </td>
                      {tierIds.map((id) => (
                        <td
                          key={id}
                          className="text-petroleum-700 font-display px-4 py-3 text-center text-base font-normal"
                        >
                          €{dbPrices[id] ?? pricing[id]}
                          {t("perMonthShort")}
                        </td>
                      ))}
                    </tr>
                    {featureRows.map((row, i) => (
                      <tr
                        key={row.labelKey}
                        className={[
                          "border-petroleum-100 border-b last:border-0",
                          i % 2 === 0 ? "bg-white" : "bg-sand-50/50",
                        ].join(" ")}
                      >
                        <td className="text-petroleum-500 px-4 py-3 font-medium">
                          {t(`rows.${row.labelKey}`)}
                        </td>
                        <ComparisonCell
                          value={
                            typeof row.essential === "string"
                              ? t(`rows.${row.essential}`)
                              : row.essential
                          }
                        />
                        <ComparisonCell
                          value={
                            typeof row.premium === "string"
                              ? t(`rows.${row.premium}`)
                              : row.premium
                          }
                        />
                        <ComparisonCell
                          value={
                            typeof row.founder === "string"
                              ? t(`rows.${row.founder}`)
                              : row.founder
                          }
                        />
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile: switcher + single card */}
              <div className="md:hidden">
                <div className="bg-petroleum-100 mb-5 flex rounded-full p-1">
                  {tierIds.map((id) => (
                    <button
                      type="button"
                      key={id}
                      onClick={() => setComparisonTier(id)}
                      className={[
                        "min-h-11 flex-1 rounded-full py-2 text-sm font-medium transition-[color,background-color,box-shadow] duration-200",
                        comparisonTier === id
                          ? "bg-petroleum-700 text-sand-50 shadow-sm"
                          : "text-petroleum-500",
                      ].join(" ")}
                    >
                      {tt(`${id}.name`)}
                    </button>
                  ))}
                </div>

                <div className="border-petroleum-100 overflow-hidden rounded-2xl border">
                  <div className="bg-sand-50 border-petroleum-100 flex items-center justify-between border-b px-5 py-4">
                    <div>
                      <span className="text-petroleum-400 text-xs font-medium tracking-wider uppercase">
                        {tt(`${activeTierId}.badge`)}
                      </span>
                      <h3 className="font-display text-petroleum-700 mt-0.5 text-xl">
                        {tt(`${activeTierId}.name`)}
                      </h3>
                    </div>
                    <div className="text-right">
                      <span className="font-display text-petroleum-700 text-2xl">
                        €{dbPrices[activeTierId] ?? pricing[activeTierId]}
                      </span>
                      <span className="text-petroleum-400 block text-xs">
                        {t("perMonthShort")}
                      </span>
                    </div>
                  </div>

                  <ul className="divide-petroleum-100 divide-y bg-white">
                    {featureRows.map((row) => {
                      const value = row[activeTierId];
                      return (
                        <li
                          key={row.labelKey}
                          className="flex items-center justify-between px-5 py-3"
                        >
                          <span className="text-petroleum-500 text-sm">
                            {t(`rows.${row.labelKey}`)}
                          </span>
                          <span className="ml-3 shrink-0">
                            {value === true && (
                              <IconCheck className="text-petroleum-700 mt-0.5 shrink-0" />
                            )}
                            {value === false && (
                              <IconMinus className="mt-0.5 shrink-0 opacity-25" />
                            )}
                            {typeof value === "string" && (
                              <span className="text-petroleum-500 text-xs">
                                {t(`rows.${value}`)}
                              </span>
                            )}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
