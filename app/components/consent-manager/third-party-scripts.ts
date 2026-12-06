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
 * The account area (`/account/...`) does not mount the scripts at all: its
 * layout passes `thirdPartyScripts={false}`.
 */
const NO_THIRD_PARTY = /^\/(?:(?:en|es)\/)?(?:consent|consentimiento)(?:\/|$)/;

export function thirdPartyScriptsAllowed(pathname: string | null): boolean {
  if (!pathname) return true;
  return !NO_THIRD_PARTY.test(pathname);
}
