"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { GIFTS_MENU_HREF, maiMenu } from "@/constants/menu";
import { METHOD_HREF } from "@/lib/treatments/method";
import {
  ALL_SERVICES_ON,
  hiddenServiceRoutes,
  menuWithoutRoutes,
  type ServiceStates,
} from "@/lib/services/state";

/**
 * Whether each service is on the website and can be booked there, for the
 * parts of the public site that run in the browser: the menus of the header
 * and the footer, the cards of the Wellness and Medicine pages, the booking
 * form.
 *
 * The site's layout reads the states on the server (`listServiceStates`) and
 * hands them in here, so they are in the HTML the page arrives with: a menu
 * entry of a service that is off the site is never drawn and then taken away.
 * Nothing is read in the browser.
 *
 * With no provider above (a component drawn on its own, in a test) every
 * service is on, which is also what a failed read comes to.
 */
const ServiceStatesContext = createContext<ServiceStates>(ALL_SERVICES_ON);

/**
 * Whether the gifts are shown (`giftsShown()`), for the menus. The switch reads
 * a SERVER environment variable (`VERCEL_ENV`), so the browser cannot ask it:
 * the layouts ask on the server and hand the answer in here as a plain boolean.
 * With no provider above it is false, so a menu drawn on its own has no entry
 * that would lead to a page that answers 404.
 */
const GiftsShownContext = createContext<boolean>(false);

/**
 * Whether the method's own page is up (the treatment «Drenaje Linfático
 * Integrativo — Método Essentia» is not hidden: its session type switched off
 * in Settings makes its page answer 404, `isTreatmentHidden`). Read by the
 * layouts on the server like the gifts' switch; with no provider above it is
 * true, as it always was before the menu had to ask.
 */
const MethodShownContext = createContext<boolean>(true);

export function ServiceStatesProvider({
  states,
  giftsShown = false,
  methodShown = true,
  children,
}: {
  states: ServiceStates;
  /** `giftsShown()`, asked by the layout on the server. */
  giftsShown?: boolean;
  /** The method's treatment is not hidden (`isTreatmentHidden`), asked by the layout on the server. */
  methodShown?: boolean;
  children: ReactNode;
}) {
  return (
    <ServiceStatesContext.Provider value={states}>
      <GiftsShownContext.Provider value={giftsShown}>
        <MethodShownContext.Provider value={methodShown}>
          {children}
        </MethodShownContext.Provider>
      </GiftsShownContext.Provider>
    </ServiceStatesContext.Provider>
  );
}

/** Whether the gifts page and its menu entry are drawn, as the layout read it. */
export function useGiftsShown(): boolean {
  return useContext(GiftsShownContext);
}

/** The two switches of each service, as the layout read them. */
export function useServiceStates(): ServiceStates {
  return useContext(ServiceStatesContext);
}

/**
 * The site's menu without the services that are off the site («Se ve en la
 * web» switched off): their pages answer 404, so nothing may link to them. The
 * gifts' entry («Regala Essentia») is in it only while the gifts are shown, for
 * the same reason: their page answers 404 otherwise. And «Método Essentia» is
 * in it only while the method's treatment is not hidden: switching its session
 * type off in Settings makes that page answer 404 too.
 */
export function useSiteMenu(): typeof maiMenu {
  const states = useServiceStates();
  const giftsShown = useGiftsShown();
  const methodShown = useContext(MethodShownContext);
  return useMemo(
    () =>
      menuWithoutRoutes(maiMenu, hiddenServiceRoutes(states)).filter(
        (section) =>
          (giftsShown || section.href !== GIFTS_MENU_HREF) &&
          (methodShown || section.href !== METHOD_HREF),
      ),
    [states, giftsShown, methodShown],
  );
}
