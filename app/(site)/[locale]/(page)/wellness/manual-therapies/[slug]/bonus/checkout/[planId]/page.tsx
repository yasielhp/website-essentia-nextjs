import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import { manualTherapyTreatments } from "@/data/services-data";
import {
  BonusCheckoutPage,
  bonusCheckoutMetadata,
} from "@/components/sections/bonus/bonus-checkout-page";
import { bonusCheckoutHref } from "@/lib/bonuses/routes";
import { isServiceOffered } from "@/lib/services/public-state";

type Props = {
  params: Promise<{ locale: string; slug: string; planId: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, slug, planId } = await params;
  return bonusCheckoutMetadata({
    locale,
    paths: {
      en: bonusCheckoutHref("en", "manual-therapies", slug, planId),
      es: bonusCheckoutHref("es", "manual-therapies", slug, planId),
    },
  });
}

export default async function ManualTherapyBonusCheckoutPage({
  params,
}: Props) {
  const { locale, slug, planId } = await params;
  setRequestLocale(locale);

  const treatment = manualTherapyTreatments.find((s) => s.id === slug);
  if (!treatment) notFound();
  // While the service cannot be booked from the website (either of its
  // switches in Settings is off) its vouchers are not sold on it either. A
  // 404 that says nothing about why, as for a plan that is not on sale. Never
  // throws; a read that fails blocks nothing, and the payment itself asks
  // again (`/api/checkout/bonus-session`).
  if (!(await isServiceOffered("manual-therapies"))) notFound();

  return (
    <BonusCheckoutPage
      locale={locale}
      family="manual-therapies"
      slug={slug}
      treatmentTitle={treatment.title}
      planId={planId}
    />
  );
}
