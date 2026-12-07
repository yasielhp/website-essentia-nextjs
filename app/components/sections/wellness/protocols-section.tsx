"use client";

import Image from "next/image";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { treatments, type Treatment } from "./data";
import { useServiceStates } from "@/components/service-states";
import { hiddenServiceRoutes } from "@/lib/services/state";

// Extract slug from href like "/wellness/contrast-therapy"
function slugFromHref(href: string): string {
  return href.split("/").pop() ?? "";
}

// ─── TreatmentCard ────────────────────────────────────────────

function TreatmentCard({
  treatment,
  tall,
}: {
  treatment: Treatment;
  tall?: boolean;
}) {
  const t = useTranslations("wellness.protocols.items");
  const tCommon = useTranslations("common");
  const slug = slugFromHref(treatment.href);
  const title = t(`${slug}.title`);
  const className = [
    "group relative overflow-hidden rounded-2xl",
    tall ? "h-72 md:h-72" : "h-64 md:h-64",
  ].join(" ");

  const inner = (
    <>
      <Image
        src={treatment.img}
        alt={title}
        fill
        sizes="(max-width: 767px) 100vw, 50vw"
        className={[
          "object-cover",
          treatment.comingSoon
            ? "grayscale-[40%]"
            : "transition-transform duration-500 group-hover:scale-105",
        ].join(" ")}
      />
      <div
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(to top, rgb(9 33 33 / 0.92), rgb(9 33 33 / 0.3), transparent)",
        }}
      />
      {treatment.comingSoon && (
        <div className="absolute top-4 left-4">
          <span className="bg-sand-100/90 text-petroleum-700 rounded-full px-3 py-1 text-xs font-medium tracking-wide uppercase">
            {tCommon("comingSoon")}
          </span>
        </div>
      )}
      <div className="absolute bottom-0 left-0 p-6">
        <h3 className="font-body text-xl text-white">{title}</h3>
        <p className="mt-2 text-sm leading-relaxed text-white/65 md:max-w-xs">
          {t(`${slug}.description`)}
        </p>
      </div>
    </>
  );

  if (treatment.comingSoon) {
    return (
      <div data-card className={className}>
        {inner}
      </div>
    );
  }

  return (
    <Link href={treatment.href} data-card className={className}>
      {inner}
    </Link>
  );
}

// ─── ProtocolsSection ─────────────────────────────────────────

export default function ProtocolsSection() {
  const t = useTranslations("wellness.protocols");
  // A service switched off the site in Settings («Se ve en la web») has no
  // page, so it has no card here either (read by the layout on the server).
  const hidden = hiddenServiceRoutes(useServiceStates());
  // Bookable first and larger; what is still coming sits below in a smaller
  // row. Split by the flag rather than by position, so the list can grow.
  const bookable = treatments.filter(
    (t) => !t.comingSoon && !hidden.includes(t.href),
  );
  const upcoming = treatments.filter((t) => t.comingSoon);

  return (
    <section id="protocols" className="bg-sand-50">
      <div className="overflow-hidden">
        <div className="mx-auto flex max-w-4xl flex-col px-5 pt-24 pb-16 md:pt-32 md:pb-16">
          <div className="flex flex-col gap-8">
            {/* ── Header ── */}
            <div>
              <h2 className="font-display text-petroleum-700 text-3xl md:text-4xl">
                {t("heading")}
              </h2>
              <p className="text-petroleum-400 mt-2 leading-relaxed">
                {t("subheading")}
              </p>
            </div>

            {/* ── Grid ── */}
            <div className="flex flex-col gap-4">
              {bookable.length > 0 && (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {bookable.map((treatment) => (
                    <TreatmentCard
                      key={treatment.href}
                      treatment={treatment}
                      tall
                    />
                  ))}
                </div>
              )}
              {upcoming.length > 0 && (
                <div
                  className={`grid grid-cols-1 gap-4 ${
                    upcoming.length > 2 ? "md:grid-cols-3" : "md:grid-cols-2"
                  }`}
                >
                  {upcoming.map((treatment) => (
                    <TreatmentCard key={treatment.href} treatment={treatment} />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
