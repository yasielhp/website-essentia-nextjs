/**
 * A post being edited, and every way the form changes it.
 *
 * Apart from the page because the editor and the sidebar both dispatch into it
 * and have no other reason to import the screen around them.
 */
import { cleanSlug } from "@/lib/blog/schema";

export type Category = { id: string; name: string };

/** The post's own fields, as the form holds them. */
export type PostFields = {
  title: string;
  slug: string;
  excerpt: string;
  content: string;
  titleEs: string;
  slugEs: string;
  excerptEs: string;
  contentEs: string;
  coverImageUrl: string;
  categoryId: string;
  status: "draft" | "published";
  publishedAt: string | null;
  seoTitle: string;
  seoDescription: string;
  seoTitleEs: string;
  seoDescriptionEs: string;
  /** The byline's id (`blog_authors`), or "" for none. */
  authorRef: string;
  coverAlt: string;
  coverAltEs: string;
};

export type FormState = PostFields & {
  loading: boolean;
  saving: boolean;
  deleting: boolean;
  confirmDelete: boolean;
  notFound: boolean;
  error: string | null;
  /**
   * The post as it was read: a save sends only what differs from it, so a
   * field nobody touched is never sent (nor judged again), and the status it
   * had decides whether the slugs may still change.
   */
  loaded: PostFields | null;
};

export type Action =
  | { type: "LOADED"; post: PostFields }
  | { type: "NOT_FOUND" }
  | { type: "SET"; field: string; value: string }
  | { type: "SET_STATUS"; value: "draft" | "published" }
  | { type: "SAVING" }
  | { type: "DELETING" }
  | { type: "CONFIRM_DELETE"; open: boolean }
  | { type: "ERROR"; msg: string }
  | { type: "DONE" };

const EMPTY: PostFields = {
  title: "",
  slug: "",
  excerpt: "",
  content: "",
  titleEs: "",
  slugEs: "",
  excerptEs: "",
  contentEs: "",
  coverImageUrl: "",
  categoryId: "",
  status: "draft",
  publishedAt: null,
  seoTitle: "",
  seoDescription: "",
  seoTitleEs: "",
  seoDescriptionEs: "",
  authorRef: "",
  coverAlt: "",
  coverAltEs: "",
};

export const init: FormState = {
  ...EMPTY,
  loading: true,
  saving: false,
  deleting: false,
  confirmDelete: false,
  notFound: false,
  error: null,
  loaded: null,
};

export function reducer(s: FormState, a: Action): FormState {
  switch (a.type) {
    case "LOADED":
      return { ...s, loading: false, ...a.post, loaded: a.post };
    case "NOT_FOUND":
      return { ...s, loading: false, notFound: true };
    case "SET":
      return { ...s, [a.field]: a.value };
    case "SET_STATUS":
      return { ...s, status: a.value };
    case "SAVING":
      return { ...s, saving: true, error: null };
    case "DELETING":
      return { ...s, deleting: true };
    case "CONFIRM_DELETE":
      return { ...s, confirmDelete: a.open };
    case "ERROR":
      return { ...s, saving: false, deleting: false, error: a.msg };
    case "DONE":
      return { ...s, saving: false, deleting: false };
    default:
      return s;
  }
}

/** The post's columns as the server stores them, from the form. */
export function columnsOf(f: PostFields): Record<string, string | null> {
  const text = (value: string) => value.trim() || null;
  return {
    title: f.title.trim(),
    slug: cleanSlug(f.slug),
    excerpt: text(f.excerpt),
    content: text(f.content),
    title_es: text(f.titleEs),
    slug_es: cleanSlug(f.slugEs) || null,
    excerpt_es: text(f.excerptEs),
    content_es: text(f.contentEs),
    cover_image_url: text(f.coverImageUrl),
    category_id: f.categoryId || null,
    author_ref: f.authorRef || null,
    cover_alt: text(f.coverAlt),
    cover_alt_es: text(f.coverAltEs),
    seo_title: text(f.seoTitle),
    seo_description: text(f.seoDescription),
    seo_title_es: text(f.seoTitleEs),
    seo_description_es: text(f.seoDescriptionEs),
  };
}

/**
 * What a save sends to `updateBlogPost`: the columns that differ from the
 * post as it was read, and the status when the editor changed it. A new cover
 * is also the sharing image, as it has always been; a sharing image an
 * assistant set apart is left alone while the cover is not touched.
 */
export function savePatch(s: FormState): Record<string, unknown> {
  const now = columnsOf(s);
  const before = s.loaded ? columnsOf(s.loaded) : {};
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(now)) {
    if (value !== (before[key] ?? null)) patch[key] = value;
  }
  if ("cover_image_url" in patch) {
    patch.seo_og_image_url = patch.cover_image_url;
  }
  if (!s.loaded || s.status !== s.loaded.status) patch.status = s.status;
  return patch;
}

/** Whether the server will refuse a change of this slug: the post is published. */
export function slugLocked(s: FormState, which: "slug" | "slugEs"): boolean {
  if (s.loaded?.status !== "published") return false;
  // A published post with no Spanish slug may be given one.
  return which === "slug" || s.loaded.slugEs.trim() !== "";
}
