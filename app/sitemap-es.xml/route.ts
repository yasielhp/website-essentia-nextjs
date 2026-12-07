import {
  siteBase,
  shownStaticRoutes,
  switchedRoutes,
  getTreatmentPaths,
  fetchBlogPosts,
} from "@/lib/sitemap-data";
import { listAllHiddenTreatments } from "@/lib/treatments/public-prices";
import { listServiceStates } from "@/lib/services/public-state";
import { hiddenServiceIds } from "@/lib/services/state";

export const revalidate = 3600;

function urlEntry(
  enPath: string,
  esPath: string,
  lastMod?: string,
  changefreq?: string,
  priority?: number,
) {
  const enUrl = `${siteBase}${enPath}`;
  const esUrl = `${siteBase}/es${esPath}`;
  const lastModStr = lastMod ? `\n    <lastmod>${lastMod}</lastmod>` : "";
  const changefreqStr = changefreq
    ? `\n    <changefreq>${changefreq}</changefreq>`
    : "";
  const priorityStr =
    priority !== undefined ? `\n    <priority>${priority}</priority>` : "";
  return `
  <url>
    <loc>${esUrl}</loc>
    <x:link rel="alternate" hreflang="en" href="${enUrl}"/>
    <x:link rel="alternate" hreflang="es" href="${esUrl}"/>
    <x:link rel="alternate" hreflang="x-default" href="${enUrl}"/>${lastModStr}${changefreqStr}${priorityStr}
  </url>`;
}

export async function GET() {
  const [blogPosts, hidden, states] = await Promise.all([
    fetchBlogPosts(),
    // Never throws; a read that fails hides nothing.
    listAllHiddenTreatments(),
    // The same: with no answer every service is on the site.
    listServiceStates(),
  ]);
  // The services switched off the site in Settings: their list page and their
  // treatments' pages answer 404. One that only cannot be booked stays.
  const offSite = hiddenServiceIds(states);

  const staticEntries = [...shownStaticRoutes(offSite), ...switchedRoutes()]
    .map((r) =>
      urlEntry(r.path, r.esPath, undefined, r.changeFrequency, r.priority),
    )
    .join("");

  const treatmentEntries = getTreatmentPaths(hidden, offSite)
    .map(({ path, esPath }) =>
      urlEntry(path, esPath, undefined, "monthly", 0.7),
    )
    .join("");

  const blogEntries = blogPosts
    .map((post) =>
      urlEntry(
        `/blog/${post.slug}`,
        `/blog/${post.slugEs ?? post.slug}`,
        post.lastModified,
        "monthly",
        0.6,
      ),
    )
    .join("");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:x="http://www.w3.org/1999/xhtml">${staticEntries}${treatmentEntries}${blogEntries}
</urlset>`;

  return new Response(xml, {
    headers: {
      "Content-Type": "application/xml",
      "Cache-Control": "public, max-age=3600, s-maxage=3600",
    },
  });
}
