"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { maiMenu } from "@/constants/menu";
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

export function ServiceStatesProvider({
  states,
  children,
}: {
  states: ServiceStates;
  children: ReactNode;
}) {
  return (
    <ServiceStatesContext.Provider value={states}>
      {children}
    </ServiceStatesContext.Provider>
  );
}

/** The two switches of each service, as the layout read them. */
export function useServiceStates(): ServiceStates {
  return useContext(ServiceStatesContext);
}

/**
 * The site's menu without the services that are off the site («Se ve en la
 * web» switched off): their pages answer 404, so nothing may link to them.
 */
export function useSiteMenu(): typeof maiMenu {
  const states = useServiceStates();
  return useMemo(
    () => menuWithoutRoutes(maiMenu, hiddenServiceRoutes(states)),
    [states],
  );
}
