import { SERVICE_ROUTES } from "@/lib/services/state";

/**
 * The Essentia method: the treatment «Drenaje Linfático Integrativo — Método
 * Essentia» (`manualTherapyTreatments`), which has its own entry in the site's
 * menu (owner's decision, 2026-12-07).
 *
 * Pure and light on purpose: the menu is drawn in the browser by the header, and
 * this file must not pull the treatments' copy (`services-data`) into that
 * bundle. The id is the treatment's id in that data, and `method.test.ts` fails
 * if the data stops having it, if the treatment is not the one the session
 * type of the same name belongs to, or if the sitemap does not list this page.
 */
export const METHOD_TREATMENT_ID = "drenaje-linfatico";

/**
 * Where the method's page is, in English (the Spanish address is
 * `i18n/routing.ts`'s: it is a treatment of the manual therapies). The menu
 * links to it, and hides the link whenever the manual therapies are off the
 * site (`menuWithoutRoutes`: a page under a hidden service answers 404).
 */
export const METHOD_HREF = `${SERVICE_ROUTES["manual-therapies"]}/${METHOD_TREATMENT_ID}`;

/**
 * The same page as a route and its parameter, which is how a link to a page
 * with a dynamic segment gets the address of the reader's language: a plain
 * string «/wellness/manual-therapies/drenaje-linfatico» is not one of the
 * routes of `i18n/routing.ts` (their key is the template with `[slug]`), so a
 * link made from it would carry the English address under «/es».
 */
export const METHOD_ROUTE = {
  pathname: "/wellness/manual-therapies/[slug]",
  params: { slug: METHOD_TREATMENT_ID },
} as const;
