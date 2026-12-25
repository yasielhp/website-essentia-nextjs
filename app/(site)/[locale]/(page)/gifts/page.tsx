import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { getOgImage } from "@/constants/metadata";
import { UNLAUNCHED_ROBOTS } from "@/constants/unlaunched";
import { GiftNotice } from "@/components/sections/gifts/gift-notice";
import { GiftStudio } from "@/components/sections/gifts/gift-studio";
import { GiftsHeader } from "@/components/sections/gifts/gifts-header";
import { buildGiftsPageModel } from "@/components/sections/gifts/page-model";
import { giftableTreatments } from "@/lib/gifts/catalog";
import { giftsOnSale, giftsShown } from "@/lib/gifts/switch";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({
  params,
}: Pick<Props, "params">): Promise<Metadata> {
  const { locale } = await params;
  // Not shown: the page answers 404 and has no title or description of its own.
  if (!giftsShown()) return {};
  const t = await getTranslations({ locale, namespace: "gifts.meta" });
  return {
    title: { absolute: t("title") },
    description: t("description"),
    // Seen on a preview or in development while nothing can be bought yet:
    // out of the index until the switch is on (and out of both sitemaps,
    // `giftRoutes` in `app/lib/sitemap-data.ts`), links still followed.
    ...(giftsOnSale() ? {} : { robots: UNLAUNCHED_ROBOTS }),
    alternates: {
      canonical: locale === "es" ? "/es/regalos" : "/gifts",
      languages: {
        en: "/gifts",
        es: "/es/regalos",
        "x-default": "/gifts",
      },
    },
    openGraph: {
      locale: locale === "es" ? "es_ES" : "en_US",
      images: getOgImage(locale),
    },
  };
}

/**
 * Gifts: a treatment given as a card, bought in steps like a booking
 * (`GiftStudio`), the treatments the centre offers being the first. A
 * dark launch: the page exists only while `giftsShown()` (the switch is on, or
 * this is not production), and what can be BOUGHT is decided again by the
 * checkout (`giftsOnSale()`), so a preview can be looked at and nothing paid.
 *
 * Everything that depends on the day or on the database is worked out here
 * (`buildGiftsPageModel`) and handed to the browser as plain values: the cards
 * with their prices already written, the validity, the days a delivery can be
 * set for. The page reads the treatment of its address and `?gift=`, so it is rendered per
 * request.
 */
export default async function GiftsPage({ params, searchParams }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  if (!giftsShown()) notFound();

  const language = locale === "es" ? "es" : "en";
  const search = await searchParams;
  // Never throws: a failed read is an empty list, which the page says.
  const treatments = await giftableTreatments(language);
  const model = buildGiftsPageModel({
    treatments,
    locale: language,
    now: new Date(),
    search,
  });

  return (
    // The same frame as the booking page, so the two flows read as one.
    <section className="bg-sand-50 md:min-h-dvh">
      <div className="mx-auto max-w-4xl px-5 pt-32 pb-24 md:pt-48">
        <GiftsHeader />
        {model.notice && <GiftNotice kind={model.notice} />}
        <GiftStudio
          items={model.items}
          initialTierId={model.initialTierId}
          expiry={model.expiry}
          bounds={model.bounds}
          deliveryTime={model.deliveryTime}
        />
      </div>
    </section>
  );
}
