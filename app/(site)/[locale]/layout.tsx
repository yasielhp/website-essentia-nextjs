import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";
import { routing } from "../../../i18n/routing";
import "../../globals.css";
import { fontVariables } from "@lib/fonts";
import { contact, OPENING_HOURS } from "@/constants/contact";
import { ConsentManager } from "@components/consent-manager";
import { AuthProvider } from "@components/auth-provider";
import { WebMcpTools } from "@components/webmcp-tools";
import { JsonLd } from "@/components/json-ld";
import { ServiceStatesProvider } from "@/components/service-states";
import { metadataBase, siteUrl } from "@/lib/site-url";
import { ORGANIZATION_LOGO_PATH } from "@/lib/seo";
import { listServiceStates } from "@/lib/services/public-state";
import { giftsShown } from "@/lib/gifts/switch";
import { isTreatmentHidden } from "@/lib/treatments/public-prices";
import { METHOD_TREATMENT_ID } from "@/lib/treatments/method";
import { shownServiceIds, type ServiceId } from "@/lib/services/state";

/**
 * The public site's root layout.
 *
 * It sits inside `[locale]` rather than at `app/` so that the locale arrives
 * through `params`. The previous root read it from `headers()`, and a dynamic
 * API in a root layout marks the whole application dynamic — which is why none
 * of these pages could be prerendered.
 */

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

type Props = {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
};

export async function generateMetadata({
  params,
}: Omit<Props, "children">): Promise<Metadata> {
  const { locale } = await params;

  return {
    metadataBase,
    title: {
      default: "Essentia — Longevity Center & Social Wellness Club in Tenerife",
      template: "%s | Essentia",
    },
    // What the centre offers today, for a page with no description of its own.
    description:
      "Wellness centre in Santa Cruz de Tenerife: manual therapies, therapeutic facials and IV therapy at Rambla de Santa Cruz, 83. Book online.",
    openGraph: {
      siteName: "Essentia Wellness Club",
      locale: locale === "es" ? "es_ES" : "en_US",
      type: "website",
      images: [{ url: "/opengraph-image", width: 1200, height: 630 }],
    },
    twitter: {
      card: "summary_large_image",
      images: ["/opengraph-image"],
    },
  };
}

/**
 * `shown` is the services that are on the site today («Se ve en la web» in
 * Settings, read by the layout): one switched off the site is not listed as a
 * service the centre has, since its pages answer 404.
 */
function buildSchemaOrg(locale: string, shown: readonly ServiceId[]) {
  const isEs = locale === "es";
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${siteUrl}/#organization`,
        name: "Essentia Wellness Club",
        url: siteUrl,
        logo: {
          "@type": "ImageObject",
          url: `${siteUrl}${ORGANIZATION_LOGO_PATH}`,
        },
        address: {
          "@type": "PostalAddress",
          streetAddress: "Rambla de Santa Cruz, 83",
          addressLocality: "Santa Cruz de Tenerife",
          addressRegion: "Santa Cruz de Tenerife",
          postalCode: "38004",
          addressCountry: "ES",
        },
        contactPoint: {
          "@type": "ContactPoint",
          telephone: contact.phone,
          email: contact.email,
          contactType: isEs ? "servicio al cliente" : "customer service",
          availableLanguage: ["Spanish", "English"],
        },
        sameAs: contact.socialMedia.map((s) => s.url),
      },
      {
        "@type": "WebSite",
        "@id": `${siteUrl}/#website`,
        url: siteUrl,
        name: "Essentia Wellness Club",
        publisher: { "@id": `${siteUrl}/#organization` },
        inLanguage: ["en-US", "es-ES"],
      },
      {
        "@type": ["LocalBusiness", "HealthAndBeautyBusiness", "MedicalClinic"],
        "@id": `${siteUrl}/#localbusiness`,
        name: "Essentia Wellness Club",
        image: `${siteUrl}${ORGANIZATION_LOGO_PATH}`,
        url: siteUrl,
        telephone: contact.phone,
        email: contact.email,
        address: {
          "@type": "PostalAddress",
          streetAddress: "Rambla de Santa Cruz, 83",
          addressLocality: "Santa Cruz de Tenerife",
          addressRegion: "Santa Cruz de Tenerife",
          postalCode: "38004",
          addressCountry: "ES",
        },
        openingHoursSpecification: [
          {
            "@type": "OpeningHoursSpecification",
            dayOfWeek: [
              "Monday",
              "Tuesday",
              "Wednesday",
              "Thursday",
              "Friday",
              "Saturday",
              "Sunday",
            ],
            opens: OPENING_HOURS.opens,
            closes: OPENING_HOURS.closes,
          },
        ],
        priceRange: "€€€",
        medicalSpecialty: isEs
          ? ["Medicina Preventiva"]
          : ["Preventive Medicine"],
        // What can be booked today, and nothing that is only announced: the
        // hyperbaric chamber, regenerative medicine, contrast and red light
        // therapy are "coming soon" pages (`UNLAUNCHED_ROUTES`).
        // Each beside the service it is, so the ones switched off the site
        // (`shown`) can be left out.
        availableService: (isEs
          ? ([
              [
                "manual-therapies",
                { "@type": "MedicalTherapy", name: "Terapias Manuales" },
              ],
              [
                "facial-therapies",
                { "@type": "MedicalTherapy", name: "Faciales Terapéuticos" },
              ],
              [
                "intravenous-therapy",
                { "@type": "MedicalTherapy", name: "Terapia IV" },
              ],
            ] as const)
          : ([
              [
                "manual-therapies",
                { "@type": "MedicalTherapy", name: "Manual Therapies" },
              ],
              [
                "facial-therapies",
                { "@type": "MedicalTherapy", name: "Therapeutic Facials" },
              ],
              [
                "intravenous-therapy",
                { "@type": "MedicalTherapy", name: "IV Therapy" },
              ],
            ] as const)
        )
          .filter(([id]) => shown.includes(id))
          .map(([, service]) => service),
      },
    ],
  };
}

export default async function SiteLayout({ children, params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();

  // Whether each service is on the site and can be booked there, read ONCE
  // here for the whole page: the schema below, and (handed down) the menus,
  // the hubs' cards and the booking form. Never throws; a read that fails
  // hides nothing. Kept for five minutes under the `service-states` tag, which
  // a switch pressed in Settings drops, and with it every page that used it.
  // The method's menu entry is drawn only while its page is up (a hidden
  // treatment answers 404). Never throws; a read that fails hides nothing.
  const states = await listServiceStates();
  const methodHidden = await isTreatmentHidden(
    "manual-therapies",
    METHOD_TREATMENT_ID,
  );
  const schemaOrg = buildSchemaOrg(locale, shownServiceIds(states));
  // Whether the gifts' menu entry is drawn: the switch reads a server
  // environment variable, so it is asked here and handed down as a boolean.
  const giftsAreShown = giftsShown();

  return (
    <html lang={locale} data-scroll-behavior="smooth" className={fontVariables}>
      <head>
        <link
          rel="alternate"
          type="text/plain"
          title="LLMs.txt"
          href="/llms.txt"
        />
        <JsonLd data={schemaOrg} />
      </head>
      <body className="antialiased">
        <ServiceStatesProvider
          states={states}
          giftsShown={giftsAreShown}
          methodShown={!methodHidden}
        >
          <AuthProvider>
            <ConsentManager locale={locale}>{children}</ConsentManager>
          </AuthProvider>
          <WebMcpTools locale={locale} />
        </ServiceStatesProvider>
      </body>
    </html>
  );
}
