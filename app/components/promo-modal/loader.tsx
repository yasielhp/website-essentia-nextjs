"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import type { PromoReply } from "@/lib/promo/response";
import { isPromoPath, promoArmed, promoLocale, promoPillShows } from "./decide";
import { pageDismissals } from "./dismissals";
import { whenPageIdle } from "./idle";
import { PromoBoundary } from "./promo-boundary";
import { replySource, whenSettled } from "./reply-source";
import { useConsentGate } from "./use-consent-answered";

/**
 * Where the promotional window enters the public site: a small client wrapper
 * that renders NOTHING until the page has loaded and the browser is idle, then
 * asks the route (`/api/promo-modal`, one request per language per page view)
 * and loads the window's own code, as a chunk of its own, ONLY when there is a
 * window to show.
 *
 * "Only when there is one" is the point of doing the asking here: the request
 * is a few hundred bytes and goes through the small browser-safe reader
 * (`response.ts`), so a site whose window is switched off (most of the time)
 * never downloads the dialog's script (its styles are utilities of the one global stylesheet, a few hundred bytes), and a visitor who will
 * be shown it does not wait on a second round trip, because the chunk is handed
 * the reply as a prop. The chunk is mounted when the reply says show, she has
 * not closed this version, the path may show it and the cookie notice is
 * answered (`promoArmed`); the delay, a hidden tab and her typing are the
 * chunk's own business (`schedule.ts`). It is mounted too when she CLOSED this
 * version, for the small button that opens it again (`promoPillShows`), and
 * for nothing else: a version she used or whose button she hid loads nothing.
 *
 * WHAT CAN GO WRONG, AND WHERE IT STOPS. The window is an extra, and nothing it
 * does may reach the site's error screen: the import of its chunk is caught
 * (a deploy that moved the file, a network that dropped: the window is simply
 * not there), and `PromoBoundary` catches anything it throws while it renders.
 *
 * This renders `null` on the server and on the first client render, so the
 * markup of every page is what it was before the window existed. It does NOT
 * make a page static or dynamic: `usePathname` only reads the path (unlike
 * `useSearchParams`), and what decides the rendering mode of these pages is
 * elsewhere (`i18n/request.ts` reads a cookie on every request).
 *
 * It is mounted in the page layout (`app/(site)/[locale]/(page)/layout.tsx`),
 * inside the consent manager and the translations, and not in the root layout
 * of the site: the 404 and the error screens replace the page layout and so
 * never carry it, and what the window reads (its words for "Close", the
 * visitor's answer to the cookie notice) is provided there.
 */

/**
 * A chunk's module, or a stand-in that draws nothing when it cannot be loaded.
 * The stand-in has the module's own type: the loader's caller hands it the
 * same props either way.
 */
export function importPromoChunk<T extends { default: unknown }>(
  load: () => Promise<T>,
): Promise<T> {
  return load().catch((error: unknown) => {
    console.error("[promo] the promotional window could not be loaded:", error);
    return { default: () => null } as unknown as T;
  });
}

const PromoModal = dynamic(
  () => importPromoChunk(() => import("./promo-modal")),
  { ssr: false },
);

function PromoModalLoaderBody({ locale }: { locale: string }) {
  const lang = promoLocale(locale);
  const pathname = usePathname();
  const consent = useConsentGate();
  const [ready, setReady] = useState(false);
  const [asked, setAsked] = useState<{
    lang: string;
    reply: PromoReply;
  } | null>(null);
  const allowed = isPromoPath(pathname);

  // After the page has loaded and the browser is idle.
  useEffect(() => whenPageIdle(() => setReady(true)), []);

  // Asks once there, and not on a page where the window never shows (she may
  // leave it and the ask is made then). The cancel is for a component that goes
  // before the answer comes.
  useEffect(() => {
    if (!ready || !allowed) return;
    return whenSettled(replySource.load(lang), (reply) =>
      setAsked({ lang, reply }),
    );
  }, [ready, allowed, lang]);

  const reply = asked?.lang === lang ? asked.reply : null;
  if (
    reply === null ||
    reply.show !== true ||
    !(
      promoArmed({
        pathname,
        reply,
        consentAnswered: consent.answered,
        dismissed: pageDismissals.all(),
      }) ||
      promoPillShows({
        pathname,
        reply,
        consentAnswered: consent.answered,
        stateOf: pageDismissals.stateOf,
      })
    )
  ) {
    return null;
  }
  return (
    <PromoBoundary>
      <PromoModal locale={locale} reply={reply} consent={consent} />
    </PromoBoundary>
  );
}

/**
 * What the layout mounts. The boundary is around the WHOLE loader, not only
 * the lazily loaded dialog: a throw from the consent hook or from anything in
 * the loader's own body would otherwise reach the site's error screen, and the
 * window is an extra that must never cost a visitor the page.
 */
export function PromoModalLoader({ locale }: { locale: string }) {
  return (
    <PromoBoundary>
      <PromoModalLoaderBody locale={locale} />
    </PromoBoundary>
  );
}
