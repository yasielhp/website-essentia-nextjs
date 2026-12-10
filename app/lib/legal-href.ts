import { getPathname } from "../../i18n/navigation";

/** The three legal pages a form or a policy links. */
export type LegalPage = "/privacy" | "/terms" | "/cookies";

/**
 * The address of a legal page in the visitor's language: `/es/privacy` on the
 * Spanish site, `/privacy` on the English one. A plain `href="/privacy"` on a
 * `next/link` is NOT localised, so a Spanish form opened the English page
 * (point of the 2026-12-09 review). Any language that is not Spanish is
 * English, the site's default. Browser-safe: the forms call it.
 */
export function legalHref(locale: string, page: LegalPage): string {
  return getPathname({ locale: locale === "es" ? "es" : "en", href: page });
}
