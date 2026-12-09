import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { PayPageContent } from "@/components/sections/booking/pay/pay-page-content";
import { loadPayPage } from "@/lib/bookings/pay-page";

/**
 * The payment page of a payment link (point 2.5): the team made a booking
 * «pendiente de pago» and sent the client this address over WhatsApp. The token
 * in it is the only thing that opens the page; `loadPayPage` answers one
 * `invalid` for every token that does not check out.
 *
 * Rendered on EVERY request and never kept: it shows one person's booking and
 * a total that must be the one the checkout computes now. Not for a search
 * engine, not in the sitemaps, not linked from anywhere on the site.
 */
export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; token: string }>;
}): Promise<Metadata> {
  const { locale, token } = await params;
  const t = await getTranslations({ locale, namespace: "booking.payLink" });
  const segment = encodeURIComponent(token);
  return {
    title: { absolute: t("metaTitle") },
    // The language pair is declared because the language selector reads it to
    // find the page's counterpart, as on the consent page.
    alternates: {
      canonical:
        locale === "es"
          ? `/es/reserva/pagar/${segment}`
          : `/booking/pay/${segment}`,
      languages: {
        en: `/booking/pay/${segment}`,
        es: `/es/reserva/pagar/${segment}`,
        "x-default": `/booking/pay/${segment}`,
      },
    },
    robots: { index: false, follow: false },
    // The address carries the token: no page the client goes on to from here
    // (the bank's, the Terms) is told where she came from.
    referrer: "no-referrer",
  };
}

export default async function BookingPayPage({
  params,
}: {
  params: Promise<{ locale: string; token: string }>;
}) {
  const { locale, token } = await params;
  setRequestLocale(locale);

  const data = await loadPayPage(
    token,
    new Date(),
    locale === "es" ? "es" : "en",
  );
  return <PayPageContent data={data} />;
}
