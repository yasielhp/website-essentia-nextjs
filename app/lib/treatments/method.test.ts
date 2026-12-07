import { describe, expect, test } from "bun:test";
import { manualTherapyTreatments } from "@/data/services-data";
import { getTreatmentPaths } from "@/lib/sitemap-data";
import { sameTreatment } from "@/lib/treatments/match";
import { METHOD_HREF, METHOD_ROUTE, METHOD_TREATMENT_ID } from "./method";
import { getPathname } from "../../../i18n/navigation";

/**
 * The menu's «Método Essentia» links to a treatment's page. The id lives here
 * (the header must not bundle the treatments' copy to learn it), so this is
 * what keeps it from drifting from the data.
 */

describe("the Essentia method's page", () => {
  const treatment = manualTherapyTreatments.find(
    (t) => t.id === METHOD_TREATMENT_ID,
  );

  test("is a treatment of the manual therapies, the Drenaje Linfático Integrativo", () => {
    expect(treatment).toBeDefined();
    expect(treatment?.title).toBe(
      "Drenaje Linfático Integrativo — Método Essentia",
    );
    // The session type of the same name (and the name it has had) is this one.
    expect(
      sameTreatment("Drenaje Linfático Integrativo", treatment!.title),
    ).toBe(true);
    expect(sameTreatment("Drenaje Linfático Avanzado", treatment!.title)).toBe(
      true,
    );
  });

  test("is the page the sitemap lists for that treatment, so the menu links to a page that exists", () => {
    const page = getTreatmentPaths().find((p) =>
      p.path.endsWith(`/${METHOD_TREATMENT_ID}`),
    );
    expect(page?.path).toBe(METHOD_HREF);
    expect(METHOD_HREF).toBe("/wellness/manual-therapies/drenaje-linfatico");
  });

  test("as a route gets the address of each language, which a plain string would not", () => {
    expect(getPathname({ locale: "en", href: METHOD_ROUTE })).toBe(METHOD_HREF);
    expect(getPathname({ locale: "es", href: METHOD_ROUTE })).toBe(
      "/es/bienestar/terapias-manuales/drenaje-linfatico",
    );
  });

  test("its route is the treatments' own: the address of one treatment of the manual therapies", () => {
    expect(METHOD_ROUTE.pathname).toBe("/wellness/manual-therapies/[slug]");
    expect(METHOD_ROUTE.params.slug).toBe(METHOD_TREATMENT_ID);
  });

  test("with the manual therapies off the site the sitemap lists no page for it either", () => {
    expect(
      getTreatmentPaths(undefined, ["manual-therapies"]).map((p) => p.path),
    ).not.toContain(METHOD_HREF);
  });
});
