import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getLocale } from "next-intl/server";
import "../globals.css";
import { fontVariables } from "@lib/fonts";
import { AuthProvider } from "@components/auth-provider";
import { ConsentManager } from "@components/consent-manager";
import { Header } from "@components/header";
import { Footer } from "@components/footer";
import { ScrollReset } from "@components/scroll-reset";
import { ServiceStatesProvider } from "@components/service-states";
import { metadataBase } from "@/lib/site-url";
import { listServiceStates } from "@/lib/services/public-state";
import { giftsShown } from "@/lib/gifts/switch";
import { isTreatmentHidden } from "@/lib/treatments/public-prices";
import { METHOD_TREATMENT_ID } from "@/lib/treatments/method";

/**
 * The account area's root layout.
 *
 * These routes sit outside `[locale]` — they are always behind a login and
 * their URLs carry no locale prefix — so the language comes from the request
 * rather than from `params`. That keeps them dynamic, which is correct: every
 * page here is specific to the signed-in user and could never be prerendered.
 */

export const metadata: Metadata = {
  // No root layout sits above this tree, so the base has to be stated here or
  // Next resolves social images against localhost.
  metadataBase,
  // Without a root layout above it any more, this area had no title at all and
  // browsers fell back to showing the URL.
  title: { default: "My account | Essentia", template: "%s | Essentia" },
  robots: { index: false, follow: false },
};

export default async function AccountLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const locale = await getLocale();
  const messages = await getMessages({ locale });
  // This area draws the public site's header and footer, so it hands them
  // what the site's own layout does: which services are on the website (one
  // switched off in Settings has no page, and no menu entry may link to it).
  // Never throws; a read that fails hides nothing.
  // And the method's entry only while its page is up (a hidden treatment
  // answers 404).
  const serviceStates = await listServiceStates();
  const methodHidden = await isTreatmentHidden(
    "manual-therapies",
    METHOD_TREATMENT_ID,
  );
  // The gifts' menu entry too: the switch reads a server environment variable,
  // so it is asked here and handed down as a boolean.
  const giftsAreShown = giftsShown();

  return (
    <html lang={locale} data-scroll-behavior="smooth" className={fontVariables}>
      <body className="antialiased">
        <AuthProvider requireSession>
          <ConsentManager locale={locale} thirdPartyScripts={false}>
            <NextIntlClientProvider messages={messages} locale={locale}>
              <ServiceStatesProvider
                states={serviceStates}
                giftsShown={giftsAreShown}
                methodShown={!methodHidden}
              >
                <ScrollReset />
                <Header />
                <main>{children}</main>
                <Footer />
              </ServiceStatesProvider>
            </NextIntlClientProvider>
          </ConsentManager>
        </AuthProvider>
      </body>
    </html>
  );
}
