/**
 * Where the third-party scripts (Google Tag Manager, and through it Google
 * Analytics, Microsoft Clarity and the Meta pixel) must never load, whatever
 * the visitor accepted.
 *
 * The informed consent page (`/consent/<token>`, `/es/consentimiento/<token>`)
 * holds the person's health answers and her signature, special category data
 * (GDPR art. 9), and its address carries the token that opens it: with the
 * scripts on, Clarity could record the questionnaire and Google and Meta would
 * receive the address. The page is reached from an email link, a full page
 * load, so deciding once, when the consent manager mounts, is enough.
 *
 * The PAYMENT LINK page (`/booking/pay/<token>`, `/es/reserva/pagar/<token>`,
 * point 2.5 of the corrections) is the same case: its address carries a live
 * token that lets whoever holds it open the payment of that booking, and the
 * page shows her first name, the treatment and the hour. With the scripts on,
 * Clarity would record it and Google and Meta would receive the address.
 *
 * The GIFTS page (`/gifts`, `/es/regalos`, point 17 of the review of
 * 2026-12-09): its form takes the name and the address of the person who
 * receives the gift, somebody else's data given by the buyer, and its live
 * preview draws that name and the dedication as text. Clarity would record
 * them. Unlike the two pages above it is reached from the site's own menu, by
 * a client-side navigation, when the scripts may already be running: so
 * `mustReloadWithoutScripts` tells the consent manager to load the page afresh
 * (a full page load, which decides again here and loads no script).
 *
 * The account area (`/account/...`) does not mount the scripts at all: its
 * layout passes `thirdPartyScripts={false}`.
 */
const NO_THIRD_PARTY =
  /^\/(?:(?:en|es)\/)?(?:consent|consentimiento|booking\/pay|reserva\/pagar|gifts|regalos)(?:\/|$)/;

export function thirdPartyScriptsAllowed(pathname: string | null): boolean {
  if (!pathname) return true;
  return !NO_THIRD_PARTY.test(pathname);
}

/**
 * Whether the page must be loaded afresh: the scripts were loaded when the
 * consent manager mounted (they cannot be unloaded) and the visitor has just
 * navigated, inside the site, to a page where they must never run. The reload
 * mounts the manager again on that page, where it loads none.
 */
export function mustReloadWithoutScripts(
  scriptsLoaded: boolean,
  pathname: string | null,
): boolean {
  return scriptsLoaded && !thirdPartyScriptsAllowed(pathname);
}
