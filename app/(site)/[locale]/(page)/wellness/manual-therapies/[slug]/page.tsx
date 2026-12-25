import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { manualTherapyTreatments } from "@/data/services-data";
import { ServiceDetailView } from "@components/sections/wellness/treatment/service-detail-view";
import { MethodTreatmentView } from "@components/sections/method/method-treatment-view";
import { METHOD_TREATMENT_ID } from "@/constants/method";
import { giftButtonProps } from "@/components/gifts/gift-button-props";
import { treatmentNames } from "@/components/gifts/gift-tier";
import { breadcrumbSchema, faqPageSchema, treatmentMetaTitle } from "@/lib/seo";
import { treatmentFaqs } from "@/lib/treatments/faqs";
import { withoutTierLabels } from "@/lib/treatments/match";
import { cardMeta } from "@/lib/treatments/prices";
import {
  isTreatmentHidden,
  listPublicTierPrices,
  listUnbookableTreatments,
} from "@/lib/treatments/public-prices";
import {
  isServiceShown,
  publicServiceState,
} from "@/lib/services/public-state";

// The page prints the price of its session type, which the centre changes
// from the dashboard: it is rebuilt at most every five minutes so a new price
// shows without a deploy (and at once when Settings saves one). Same figure as
// `TIER_PRICES_REVALIDATE_SECONDS`; Next needs it written here as a literal.
export const revalidate = 300;
import { JsonLd } from "@/components/json-ld";

type Props = { params: Promise<{ slug: string; locale: string }> };

export async function generateStaticParams() {
  return manualTherapyTreatments.map((s) => ({ slug: s.id }));
}

/**
 * `manualTherapyTreatments` holds one language only, so taking the title and
 * description straight from it served the English copy on both trees — every
 * one of these pages was a duplicate of its Spanish twin, and Google saw
 * sixteen pages competing on the same title and snippet. The card copy in
 * `wellness.treatments` is already translated; this reads that instead.
 */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, locale } = await params;
  const service = manualTherapyTreatments.find((s) => s.id === slug);
  // A treatment whose session type is switched off has no page while it is
  // off: no title or description of its own on the 404 either.
  if (!service || (await isTreatmentHidden("manual-therapies", slug)))
    return {};
  // Nor has any treatment of a service that is switched off the site.
  if (!(await isServiceShown("manual-therapies"))) return {};

  const t = await getTranslations({ locale, namespace: "wellness.treatments" });
  const cardKey = `manualTherapiesCards.${slug}`;
  const title = t.has(`${cardKey}.title`)
    ? t(`${cardKey}.title`)
    : service.title;
  // A card's description can run past what a search result shows; where it
  // does, the card carries a shorter one written for this.
  const description = t.has(`${cardKey}.metaDescription`)
    ? t(`${cardKey}.metaDescription`)
    : t.has(`${cardKey}.description`)
      ? t(`${cardKey}.description`)
      : service.description;

  return {
    title: {
      absolute: treatmentMetaTitle(title, t("manualTherapyMetaSuffix")),
    },
    description,
    alternates: {
      canonical:
        locale === "es"
          ? `/es/bienestar/terapias-manuales/${slug}`
          : `/wellness/manual-therapies/${slug}`,
      languages: {
        en: `/wellness/manual-therapies/${slug}`,
        es: `/es/bienestar/terapias-manuales/${slug}`,
        "x-default": `/wellness/manual-therapies/${slug}`,
      },
    },
  };
}

export default async function ManualTherapyDetailPage({ params }: Props) {
  const { slug, locale } = await params;
  setRequestLocale(locale);

  const found = manualTherapyTreatments.find((s) => s.id === slug);
  // Switched off in Settings: 404 while it is off, not a redirect. The page
  // comes back by itself when it is switched on, and a 404 tells a search
  // engine to drop it until then, where a redirect to the list would be read
  // as a soft 404 (or, permanent, be kept by browsers after it is back).
  if (!found || (await isTreatmentHidden("manual-therapies", slug))) notFound();
  // What the switches of the service's session types come to. None on the web:
  // none of its treatments has a page, the same 404. Not bookable online, the
  // service or this treatment («Se puede reservar»): the page stays, with no
  // booking button and no voucher offer. Never throws; a read that fails hides
  // and blocks nothing.
  const { shown, offered } = await publicServiceState("manual-therapies");
  if (!shown) notFound();
  const bookable =
    offered &&
    !(await listUnbookableTreatments("manual-therapies")).includes(slug);
  // The view is a client component, so what it is handed is written into the
  // page: without the labels its session type has carried, which are for the
  // server to find it by and not for the page to show.
  const service = withoutTierLabels(found);
  // The same line as its card on the list, read on the server. Never throws:
  // with no price to show it is the length alone.
  const prices = await listPublicTierPrices("manual-therapies");
  const metaLine = cardMeta(
    prices,
    found.title,
    found.durations,
    locale === "es" ? "es" : "en",
  );

  // The gift button, decided here on the server (the switch it follows is an
  // environment variable); nothing is read while the gifts are not shown.
  const gift = await giftButtonProps({
    serviceId: "manual-therapies",
    titles: treatmentNames(found),
    locale: locale === "es" ? "es" : "en",
  });

  const t = await getTranslations("wellness.pages");

  // The Método Essentia's treatment has a composition of its own; every other
  // treatment keeps the common view. Both take the same props.
  const View =
    service.id === METHOD_TREATMENT_ID
      ? MethodTreatmentView
      : ServiceDetailView;

  // The list shown and the FAQPage schema are this one list, in the page's
  // language.
  const faqs = treatmentFaqs(service.id, await getTranslations("serviceFaqs"));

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
          {
            name: service.title,
            url: `/wellness/manual-therapies/${service.id}`,
          },
        ])}
      />
      <JsonLd data={faqPageSchema(faqs)} />
      <View
        service={service}
        bookingHref={
          bookable
            ? `/booking?service=manual-therapies&treatment=${service.id}`
            : null
        }
        backHref="/wellness/manual-therapies#treatments"
        bonusFamily="manual-therapies"
        metaLine={metaLine}
        gift={gift}
        faqs={faqs}
      />
    </>
  );
}
