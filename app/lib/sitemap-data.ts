import { unstable_cache } from "next/cache";

/** Cache tag for the published-post list the sitemaps build from. */
export const BLOG_POSTS_CACHE_TAG = "blog-posts";
import { insforgePublic as insforge } from "@/lib/insforge-public";
import {
  facialTreatments,
  ivProtocols,
  manualTherapyTreatments,
} from "@/data/services-data";
import { contact } from "@/constants/contact";
import { isUnlaunched } from "@/constants/unlaunched";
import { giftsOnSale } from "@/lib/gifts/switch";
import {
  NOTHING_HIDDEN,
  type HiddenTreatments,
} from "@/lib/treatments/visibility";
import { SERVICE_ROUTES, type ServiceId } from "@/lib/services/state";

export const siteBase =
  process.env.NEXT_PUBLIC_APP_URL ?? `https://${contact.domain}`;

const allStaticRoutes = [
  { path: "/", esPath: "/", priority: 1.0, changeFrequency: "weekly" },
  {
    path: "/wellness",
    esPath: "/bienestar",
    priority: 0.9,
    changeFrequency: "weekly",
  },
  {
    path: "/wellness/contrast-therapy",
    esPath: "/bienestar/terapia-de-contraste",
    priority: 0.8,
    changeFrequency: "monthly",
  },
  {
    path: "/wellness/red-light-therapy",
    esPath: "/bienestar/terapia-de-luz-roja",
    priority: 0.8,
    changeFrequency: "monthly",
  },
  {
    path: "/wellness/breathing-sessions",
    esPath: "/bienestar/sesiones-de-respiracion",
    priority: 0.8,
    changeFrequency: "monthly",
  },
  {
    path: "/wellness/functional-wellbeing",
    esPath: "/bienestar/bienestar-funcional",
    priority: 0.8,
    changeFrequency: "monthly",
  },
  {
    path: "/wellness/manual-therapies",
    esPath: "/bienestar/terapias-manuales",
    priority: 0.8,
    changeFrequency: "monthly",
  },
  {
    path: "/wellness/facial-therapies",
    esPath: "/bienestar/terapias-faciales",
    priority: 0.8,
    changeFrequency: "monthly",
  },
  {
    path: "/medicine",
    esPath: "/medicina",
    priority: 0.9,
    changeFrequency: "weekly",
  },
  {
    path: "/medicine/hyperbaric-chambers",
    esPath: "/medicina/camaras-hiperbaricas",
    priority: 0.8,
    changeFrequency: "monthly",
  },
  {
    path: "/medicine/intravenous-therapy",
    esPath: "/medicina/terapia-intravenosa",
    priority: 0.8,
    changeFrequency: "monthly",
  },
  {
    path: "/medicine/regenerative-medicine",
    esPath: "/medicina/medicina-regenerativa",
    priority: 0.8,
    changeFrequency: "monthly",
  },
  {
    path: "/experiences",
    esPath: "/experiencias",
    priority: 0.8,
    changeFrequency: "weekly",
  },
  {
    path: "/experiences/memberships",
    esPath: "/experiencias/membresias",
    priority: 0.85,
    changeFrequency: "weekly",
  },
  {
    path: "/experiences/running-club",
    esPath: "/experiencias/running-club",
    priority: 0.7,
    changeFrequency: "monthly",
  },
  {
    path: "/experiences/education-programs",
    esPath: "/experiencias/programas-educativos",
    priority: 0.7,
    changeFrequency: "monthly",
  },
  {
    path: "/about",
    esPath: "/nosotros",
    priority: 0.7,
    changeFrequency: "monthly",
  },
  { path: "/blog", esPath: "/blog", priority: 0.8, changeFrequency: "daily" },
  {
    path: "/reviews",
    esPath: "/testimonios",
    priority: 0.7,
    changeFrequency: "weekly",
  },
  {
    path: "/shop",
    esPath: "/tienda",
    priority: 0.6,
    changeFrequency: "weekly",
  },
  {
    path: "/contact",
    esPath: "/contacto",
    priority: 0.7,
    changeFrequency: "monthly",
  },
  {
    path: "/booking",
    esPath: "/reserva",
    priority: 0.9,
    changeFrequency: "weekly",
  },
  // Untranslated in `i18n/routing.ts`, so both locales share the path. They are
  // indexable and `llms.txt` lists them, so leaving them out only meant the
  // sitemap disagreed with the site.
  {
    path: "/legal",
    esPath: "/legal",
    priority: 0.3,
    changeFrequency: "yearly",
  },
  {
    path: "/privacy",
    esPath: "/privacy",
    priority: 0.3,
    changeFrequency: "yearly",
  },
  {
    path: "/terms",
    esPath: "/terms",
    priority: 0.3,
    changeFrequency: "yearly",
  },
  {
    path: "/cookies",
    esPath: "/cookies",
    priority: 0.3,
    changeFrequency: "yearly",
  },
] as const;

/**
 * What the sitemap actually offers.
 *
 * A sitemap is a list of pages worth indexing, so the "Coming Soon" routes are
 * filtered out rather than deleted — a service launching only has to leave
 * `UNLAUNCHED_ROUTES` and it reappears here with its priority intact.
 */
export const staticRoutes = allStaticRoutes.filter(
  (r) => !isUnlaunched(r.path),
);

/**
 * The same routes, less the list page of every service that is switched off
 * the site in Settings (`offSite`: «Se ve en la web» off, from
 * `listServiceStates`): its page answers 404 while it is off. A service that
 * is on the site and merely cannot be booked online stays: its page exists.
 * With nothing handed in (no read, or one that failed) every route is listed.
 */
export function shownStaticRoutes(offSite: readonly ServiceId[] = []) {
  const gone: string[] = offSite.map((id) => SERVICE_ROUTES[id]);
  return staticRoutes.filter((r) => !gone.includes(r.path));
}

/**
 * The pages that are listed only while a switch of the site is on, which a
 * fixed list like `UNLAUNCHED_ROUTES` cannot say: the gifts page exists on a
 * preview while nothing can be bought, and is then out of the index and out of
 * both sitemaps until `GIFTS_ON_SALE` is turned on. Appended by the two
 * sitemap routes after `shownStaticRoutes`, so that function (and what it is
 * tested against) does not change. `llms.txt` lists only what can be booked, so
 * a page of this kind has no entry to leave out of it.
 */
export function switchedRoutes(
  on: { gifts: boolean } = { gifts: giftsOnSale() },
): {
  path: string;
  esPath: string;
  priority: number;
  changeFrequency: string;
}[] {
  return on.gifts
    ? [
        {
          path: "/gifts",
          esPath: "/regalos",
          priority: 0.7,
          changeFrequency: "monthly",
        },
      ]
    : [];
}

/**
 * The page of every treatment, less those whose session type is switched off
 * (`hidden`, from `listAllHiddenTreatments`) and every treatment of a service
 * that is switched off the site (`offSite`): their page answers 404 while it
 * is off, and a sitemap lists only pages worth indexing.
 */
export function getTreatmentPaths(
  hidden: HiddenTreatments = NOTHING_HIDDEN,
  offSite: readonly ServiceId[] = [],
): { path: string; esPath: string }[] {
  const shown =
    (family: keyof HiddenTreatments) =>
    (t: { id: string }): boolean =>
      !offSite.includes(family) && !hidden[family].includes(t.id);
  return [
    ...manualTherapyTreatments.filter(shown("manual-therapies")).map((t) => ({
      path: `/wellness/manual-therapies/${t.id}`,
      esPath: `/bienestar/terapias-manuales/${t.id}`,
    })),
    ...facialTreatments.filter(shown("facial-therapies")).map((t) => ({
      path: `/wellness/facial-therapies/${t.id}`,
      esPath: `/bienestar/terapias-faciales/${t.id}`,
    })),
    ...ivProtocols.filter(shown("intravenous-therapy")).map((p) => ({
      path: `/medicine/intravenous-therapy/${p.id}`,
      esPath: `/medicina/terapia-intravenosa/${p.id}`,
    })),
  ];
}

export type BlogPost = {
  slug: string;
  slugEs: string | null;
  lastModified?: string;
};

export const fetchBlogPosts = unstable_cache(
  async (): Promise<BlogPost[]> => {
    try {
      const { data } = await insforge.database
        .from("blog_posts")
        .select("slug, slug_es, published_at")
        .eq("status", "published")
        .order("published_at", { ascending: false });
      return (
        (data as {
          slug: string;
          slug_es: string | null;
          published_at: string | null;
        }[]) ?? []
      ).map((post) => ({
        slug: post.slug,
        slugEs: post.slug_es ?? null,
        lastModified: post.published_at
          ? post.published_at.split("T")[0]
          : undefined,
      }));
    } catch {
      return [];
    }
  },
  ["sitemap-blog-posts"],
  // Tagged so publishing a post can drop this cache immediately, rather than
  // leaving the sitemaps an hour behind the blog itself.
  { revalidate: 3600, tags: [BLOG_POSTS_CACHE_TAG] },
);
