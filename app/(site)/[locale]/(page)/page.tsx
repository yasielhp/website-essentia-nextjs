import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { getOgImage } from "@/constants/metadata";
import Hero from "@components/sections/home/hero";
import BrandStatement from "@components/sections/home/brand-statement";
import ServicesOverview from "@components/sections/home/services-overview";
import Testimonials from "@components/sections/home/testimonials";
import CommunitySection from "@components/sections/home/community-section";
import AboutTeaser from "@components/sections/home/about-teaser";
import MethodBlock from "@components/sections/home/method-block";
import { GiftHomeSection } from "@components/sections/gifts/gift-home-section";
import { METHOD_TREATMENT_ID } from "@/constants/method";
import { isTreatmentHidden } from "@/lib/treatments/public-prices";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "home.meta" });
  return {
    title: {
      absolute: t("title"),
    },
    description: t("description"),
    alternates: {
      canonical: locale === "es" ? "/es" : "/",
      languages: {
        en: "/",
        es: "/es",
        "x-default": "/",
      },
    },
    openGraph: {
      locale: locale === "es" ? "es_ES" : "en_US",
      images: getOgImage(locale),
    },
  };
}

export default async function Home({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  // The method's block leads to its treatment's page, which answers 404 while
  // that treatment's session type is switched off in Settings: the block is not
  // drawn then (the service's own switches are read in the browser from the
  // layout's states). Never throws; a read that fails hides nothing.
  const methodHidden = await isTreatmentHidden(
    "manual-therapies",
    METHOD_TREATMENT_ID,
  );

  return (
    <>
      <Hero />
      <BrandStatement />
      <MethodBlock hidden={methodHidden} />
      <ServicesOverview />
      {/* «Regala tiempo. Regala cuidado.»: draws nothing while the gifts are
          not shown (it asks the gifts' switch itself, on the server). */}
      <GiftHomeSection />
      {/* TODO: re-add <MembershipTeaser /> when memberships go live */}
      <Testimonials />
      {/* TODO: re-add <TheSpace /> when the new premises open — the section
          describes a building, and there is none to describe right now. Its
          copy is still in home.theSpace. */}
      <AboutTeaser />
      <CommunitySection />
    </>
  );
}
