/**
 * A post being written, and every way the form changes it.
 *
 * Apart from the page because the editor and the sidebar both dispatch into it
 * and have no other reason to import the screen around them.
 */
import { cleanSlug } from "@/lib/blog/schema";

export type Category = { id: string; name: string };

export type FormState = {
  saving: boolean;
  error: string | null;
  title: string;
  slug: string;
  excerpt: string;
  content: string;
  titleEs: string;
  excerptEs: string;
  contentEs: string;
  coverImageUrl: string;
  categoryId: string;
  status: "draft" | "published";
  seoTitle: string;
  seoDescription: string;
  seoTitleEs: string;
  seoDescriptionEs: string;
  /** The byline's id (`blog_authors`), or "" for none. */
  authorRef: string;
  coverAlt: string;
  coverAltEs: string;
};

export type Action =
  | {
      type: "SET";
      field: keyof Omit<FormState, "saving" | "error">;
      value: string;
    }
  | { type: "SET_STATUS"; value: "draft" | "published" }
  | { type: "SAVING" }
  | { type: "ERROR"; msg: string }
  | { type: "DONE" };

export const init: FormState = {
  saving: false,
  error: null,
  title: "",
  slug: "",
  excerpt: "",
  content: "",
  titleEs: "",
  excerptEs: "",
  contentEs: "",
  coverImageUrl: "",
  categoryId: "",
  status: "draft",
  seoTitle: "",
  seoDescription: "",
  seoTitleEs: "",
  seoDescriptionEs: "",
  authorRef: "",
  coverAlt: "",
  coverAltEs: "",
};

/**
 * What the form sends to `createBlogPost`: the columns of the post, an empty
 * field as nothing at all (the server stores NULL), the cover doubling as the
 * sharing image as it always has, and the status chosen. The server checks it
 * all again.
 */
export function createPayload(s: FormState): Record<string, unknown> {
  const text = (value: string) => value.trim() || null;
  return {
    title: s.title.trim(),
    slug: cleanSlug(s.slug),
    excerpt: text(s.excerpt),
    content: text(s.content),
    title_es: text(s.titleEs),
    excerpt_es: text(s.excerptEs),
    content_es: text(s.contentEs),
    cover_image_url: text(s.coverImageUrl),
    seo_og_image_url: text(s.coverImageUrl),
    cover_alt: text(s.coverAlt),
    cover_alt_es: text(s.coverAltEs),
    category_id: s.categoryId || null,
    author_ref: s.authorRef || null,
    seo_title: text(s.seoTitle),
    seo_description: text(s.seoDescription),
    seo_title_es: text(s.seoTitleEs),
    seo_description_es: text(s.seoDescriptionEs),
    status: s.status,
  };
}

export function reducer(s: FormState, a: Action): FormState {
  switch (a.type) {
    case "SET":
      return { ...s, [a.field]: a.value };
    case "SET_STATUS":
      return { ...s, status: a.value };
    case "SAVING":
      return { ...s, saving: true, error: null };
    case "ERROR":
      return { ...s, saving: false, error: a.msg };
    case "DONE":
      return { ...s, saving: false };
    default:
      return s;
  }
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
