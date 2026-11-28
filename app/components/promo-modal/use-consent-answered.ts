"use client";

import { useConsentManager } from "@c15t/nextjs";
import { consentAnswered } from "./decide";

/**
 * Whether the visitor has answered the cookie notice and nothing of it is on
 * screen. The signal is the consent manager's own (`@c15t/nextjs`): its state
 * re-renders whoever reads it, so the window waits while the banner is up and
 * the settings dialog is open, and is released the moment she answers, with no
 * event of ours and no change to `consent-manager/`. The rule itself
 * (`consentAnswered`) is pure and lives with the other decisions.
 *
 * It must run under `ConsentManager` (the site layout wraps every page in it),
 * as the hook throws outside its provider.
 */
export function useConsentAnswered(): boolean {
  const { hasConsented, activeUI } = useConsentManager();
  return consentAnswered({ hasConsented: hasConsented(), activeUI });
}
