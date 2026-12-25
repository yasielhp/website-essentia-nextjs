import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import TreatmentSection from "@components/sections/wellness/treatment/treatment-section";
import { treatments } from "@components/sections/wellness/treatment/data";
import { ServiceFaq } from "@/components/sections/service-faq";
import { serviceFaqs } from "@/data/service-faqs";
import { shownFaqs } from "@/lib/treatments/faqs";
import {
  bookableServices,
  manualTherapyTreatments,
} from "@/data/services-data";
import {
  breadcrumbSchema,
  faqPageSchema,
  medicalTherapySchema,
} from "@/lib/seo";
import { getOgImage } from "@/constants/metadata";
import { JsonLd } from "@/components/json-ld";
import { cardLines } from "@/lib/treatments/prices";
import {
  listHiddenTreatments,
  listUnbookableTreatments,
  listPublicTierPrices,
} from "@/lib/treatments/public-prices";
import {
  isServiceShown,
  publicServiceState,
} from "@/lib/services/public-state";

// The cards print the price of each session type, which the centre changes
// from the dashboard: the page is rebuilt at most every five minutes so a new
// price shows without a deploy. Same figure as
// `TIER_PRICES_REVALIDATE_SECONDS`; Next needs it written here as a literal.
export const revalidate = 300;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  // A service switched off the site has no page while it is off: no title or
  // description of its own on the 404 either.
  if (!(await isServiceShown("manual-therapies"))) return {};
  const t = await getTranslations({
    locale,
    namespace: "wellness.pages.manual-therapies",
  });
  return {
    title: { absolute: t("metaTitle") },
    description: t("metaDescription"),
    alternates: {
      canonical:
        locale === "es"
          ? "/es/bienestar/terapias-manuales"
          : "/wellness/manual-therapies",
      languages: {
        en: "/wellness/manual-therapies",
        es: "/es/bienestar/terapias-manuales",
        "x-default": "/wellness/manual-therapies",
      },
    },
    openGraph: {
      locale: locale === "es" ? "es_ES" : "en_US",
      images: getOgImage(locale),
    },
  };
}

export default async function ManualTherapiesPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  // What the switches of its session types come to, read on the server. None
  // of them on the web: 404 while it is so, not a redirect (the page comes back
  // by itself, and a redirect to the hub would read as a soft 404). On the site
  // but none bookable online: the page stays and its cards lose «Reservar».
  // Never throws; a read that fails hides nothing and blocks nothing.
  const { shown, offered } = await publicServiceState("manual-therapies");
  if (!shown) notFound();

  const t = await getTranslations("wellness.pages");
  const service = bookableServices.find((s) => s.id === "manual-therapies");
  // Read here, on the server, so each card arrives with its price in the
  // HTML. Never throws: with no prices the cards show their duration alone.
  const prices = await listPublicTierPrices("manual-therapies");
  // The treatments whose session type is switched off get no card. The same
  // cached read; one that fails hides nothing.
  const hidden = await listHiddenTreatments("manual-therapies");
  // Those with «Se puede reservar» off keep their card, without the button.
  const unbookable = await listUnbookableTreatments("manual-therapies");
  // The questions in the page's language, with no hidden treatment named:
  // the list shown and the FAQPage schema are this one list.
  const faqs = shownFaqs(
    "manual-therapies",
    serviceFaqs["manual-therapies"] ?? [],
    hidden,
    await getTranslations("serviceFaqs"),
  );
  const lines = cardLines(
    manualTherapyTreatments.filter((t) => !hidden.includes(t.id)),
    prices,
    locale === "es" ? "es" : "en",
  );
  return (
    <>
      <JsonLd
        data={breadcrumbSchema([
          { name: t("breadcrumbHome"), url: "/" },
          { name: t("breadcrumbWellness"), url: "/wellness" },
          {
            name: t("manual-therapies.breadcrumb"),
            url: "/wellness/manual-therapies",
          },
        ])}
      />
      <JsonLd data={faqPageSchema(faqs)} />
      <JsonLd
        data={medicalTherapySchema({
          name: service?.title ?? "manual-therapies",
          description: service?.description ?? "",
          url: "/wellness/manual-therapies",
          category: "wellness",
        })}
      />
      <TreatmentSection
        data={treatments["manual-therapies"]}
        cardLines={lines}
        hiddenIds={hidden}
        bookable={offered}
        unbookableIds={unbookable}
      />
      <ServiceFaq faqs={faqs} />
    </>
  );
}
