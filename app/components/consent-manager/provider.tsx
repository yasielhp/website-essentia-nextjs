"use client";

import { useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import {
  ConsentDialog,
  ConsentManagerProvider,
  ConsentBanner,
  ConsentDialogTrigger,
} from "@c15t/nextjs";
import { DevTools } from "@c15t/dev-tools/react";
import { policyPackPresets } from "c15t";
import { theme } from "./theme";
import { googleTagManager } from "@c15t/scripts/google-tag-manager";
import {
  mustReloadWithoutScripts,
  thirdPartyScriptsAllowed,
} from "./third-party-scripts";

/**
 * The cookie banner and its settings dialog.
 *
 * What the site really loads, and the banner must say (read in the public GTM
 * container GTM-PG2XXVKW on 2026-12-06): Google Analytics 4 (the Google tag),
 * Microsoft Clarity (needs `analytics_storage`, i.e. "measurement") and the
 * Meta pixel (needs `ad_storage` and `ad_user_data`, i.e. "marketing"). So
 * only three categories are offered: a purpose the site does not have is not
 * offered. If a tag is added to the container, the banner text, the categories
 * and the Cookie Policy table change with it.
 *
 * GTM itself is loaded in every case by c15t (Consent Mode v2, everything
 * denied until the visitor accepts), except where `thirdPartyScriptsAllowed`
 * says no and in the account area (`thirdPartyScripts={false}`).
 */
const esTranslations = {
  common: {
    acceptAll: "Aceptar todo",
    rejectAll: "Rechazar todo",
    customize: "Configurar",
    save: "Guardar ajustes",
    close: "Cerrar",
    securedBy: "Seguridad por",
  },
  cookieBanner: {
    title: "Cookies en Essentia",
    description:
      "Usamos cookies propias necesarias para que la web funcione. Solo si las aceptas, usaremos también cookies de terceros: Google Analytics y Microsoft Clarity, para saber cómo se usa la web (Clarity graba de forma anónima clics y desplazamientos), y el píxel de Meta, para medir nuestros anuncios. Puedes aceptarlas, rechazarlas o elegir cuáles, y cambiar de opinión cuando quieras con el botón de la huella.",
  },
  consentManagerDialog: {
    title: "Configuración de cookies",
    description:
      "Elige qué cookies permites. Las necesarias no se pueden desactivar. Puedes cambiar tu elección en cualquier momento con el botón de la huella, abajo a la izquierda.",
  },
  consentTypes: {
    necessary: {
      title: "Necesarias",
      description:
        "Mantienen tu sesión, el idioma, tu reserva en curso y tu elección sobre las cookies. Sin ellas la web no funciona.",
    },
    measurement: {
      title: "Analítica",
      description:
        "Google Analytics y Microsoft Clarity: estadísticas de uso y grabaciones anónimas de la navegación (clics y desplazamientos, sin lo que escribes en los formularios) para mejorar la web.",
    },
    marketing: {
      title: "Publicidad",
      description:
        "Píxel de Meta: mide qué visitas llegan desde nuestros anuncios en Facebook e Instagram.",
    },
  },
  legalLinks: {
    privacyPolicy: "Política de privacidad",
    cookiePolicy: "Política de cookies",
    termsOfService: "Términos y condiciones",
  },
};

const enTranslations = {
  common: {
    acceptAll: "Accept all",
    rejectAll: "Reject all",
    customize: "Settings",
    save: "Save settings",
    close: "Close",
    securedBy: "Secured by",
  },
  cookieBanner: {
    title: "Cookies at Essentia",
    description:
      "We use our own cookies, which the website needs to work. Only if you accept them will we also use third-party cookies: Google Analytics and Microsoft Clarity, to learn how the website is used (Clarity anonymously records clicks and scrolling), and the Meta pixel, to measure our ads. You can accept them, reject them or choose which ones, and change your mind at any time with the fingerprint button.",
  },
  consentManagerDialog: {
    title: "Cookie settings",
    description:
      "Choose which cookies you allow. The necessary ones cannot be switched off. You can change your choice at any time with the fingerprint button, bottom left.",
  },
  consentTypes: {
    necessary: {
      title: "Necessary",
      description:
        "They keep your session, your language, the booking you are making and your cookie choice. The website does not work without them.",
    },
    measurement: {
      title: "Analytics",
      description:
        "Google Analytics and Microsoft Clarity: usage statistics and anonymous recordings of browsing (clicks and scrolling, without what you type into forms) to improve the website.",
    },
    marketing: {
      title: "Advertising",
      description:
        "Meta pixel: measures which visits come from our ads on Facebook and Instagram.",
    },
  },
  legalLinks: {
    privacyPolicy: "Privacy Policy",
    cookiePolicy: "Cookie Policy",
    termsOfService: "Terms and Conditions",
  },
};

type Locale = "es" | "en";

const LEGAL_LINKS: Record<
  Locale,
  { privacyPolicy: { href: string }; cookiePolicy: { href: string } }
> = {
  es: {
    privacyPolicy: { href: "/es/privacy" },
    cookiePolicy: { href: "/es/cookies" },
  },
  en: {
    privacyPolicy: { href: "/privacy" },
    cookiePolicy: { href: "/cookies" },
  },
};

export default function ConsentManagerClient({
  children,
  locale,
  thirdPartyScripts = true,
}: {
  children: ReactNode;
  locale: string;
  thirdPartyScripts?: boolean;
}) {
  const pathname = usePathname();
  // Decided once, when the manager mounts: c15t is not asked to unload a
  // script. The consent and payment-link pages are reached by a full page load
  // (an email link); the gifts page is reached from the menu, so a client-side
  // navigation to it with the scripts running loads it afresh (below).
  const [scripts] = useState(() =>
    process.env.NEXT_PUBLIC_GTM_ID &&
    thirdPartyScripts &&
    thirdPartyScriptsAllowed(pathname)
      ? [googleTagManager({ id: process.env.NEXT_PUBLIC_GTM_ID })]
      : [],
  );
  const scriptsLoaded = scripts.length > 0;
  useEffect(() => {
    if (mustReloadWithoutScripts(scriptsLoaded, pathname)) {
      window.location.reload();
    }
  }, [scriptsLoaded, pathname]);
  const lang: Locale = locale === "es" ? "es" : "en";

  return (
    <ConsentManagerProvider
      options={{
        mode: "offline",
        overrides: { country: "ES" },
        theme,
        scripts,
        consentCategories: ["necessary", "measurement", "marketing"],
        legalLinks: LEGAL_LINKS[lang],
        offlinePolicy: {
          policyPacks: [
            policyPackPresets.europeOptIn(),
            policyPackPresets.worldNoBanner(),
          ],
        },
        i18n: {
          locale: lang,
          detectBrowserLanguage: false,
          messages: {
            es: esTranslations,
            en: enTranslations,
          },
        },
      }}
    >
      <ConsentBanner legalLinks={["privacyPolicy", "cookiePolicy"]} />
      <ConsentDialog />
      <ConsentDialogTrigger
        icon="fingerprint"
        showWhen="always"
        defaultPosition="bottom-left"
        size="sm"
        className="max-md:min-h-11 max-md:min-w-11"
      />
      <DevTools disabled={process.env.NODE_ENV === "production"} />
      {children}
    </ConsentManagerProvider>
  );
}
