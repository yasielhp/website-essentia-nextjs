"use client";

import { useConsentManager } from "@c15t/nextjs";
import { consentAnswered, consentGateOf, type ConsentGate } from "./decide";

/**
 * What the visitor has said to the cookie notice. The signal is the consent
 * manager's own (`@c15t/nextjs`): its state re-renders whoever reads it, so the
 * window waits while the banner is up and the settings dialog is open, and is
 * released the moment she answers, with no event of ours and no change to
 * `consent-manager/`. The rules themselves (`consentAnswered`, the moment she
 * answered) are pure and live with the other decisions in `decide.ts`.
 *
 * A COUPLING TO KNOW ABOUT. `hasConsented()` is "has she chosen", and it is the
 * right question only because the provider is configured so that EVERY visitor
 * gets the opt-in banner: `overrides: { country: "ES" }` in
 * `consent-manager/provider.tsx`, with the opt-in policy for Europe. If that is
 * ever changed to a jurisdiction that shows no banner (the `worldNoBanner`
 * policy is in the same file), nobody would ever "choose", `hasConsented()`
 * would stay false for ever, and the window would never show. A test
 * (`loader.test.tsx`) pins the override; whoever changes it has to change what
 * "answered" means here too.
 *
 * It must run under `ConsentManager` (the site layout wraps every page in it),
 * as the hook throws outside its provider.
 */
export function useConsentAnswered(): boolean {
  const { hasConsented, activeUI } = useConsentManager();
  return consentAnswered({ hasConsented: hasConsented(), activeUI });
}

/**
 * The same, with WHEN she answered (c15t's `consentInfo.time`), so the window
 * can leave a moment after the click that closed the notice. The object is new
 * on every render; whoever puts it in a dependency list uses its two fields.
 */
export function useConsentGate(): ConsentGate {
  const { hasConsented, activeUI, consentInfo } = useConsentManager();
  return consentGateOf({
    hasConsented: hasConsented(),
    activeUI,
    consentTime: consentInfo?.time,
  });
}
