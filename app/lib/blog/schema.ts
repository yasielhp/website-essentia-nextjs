import { z } from "zod";

/**
 * What may be written to the blog, and the words a refusal is said in.
 *
 * PURE and safe to bundle for the browser: the panel reads the limits and the
 * error keys from here, and the server module (`posts.ts`, `categories.ts`,
 * `authors.ts`) validates with the same schemas, so the screen and the server
 * cannot disagree about a limit. Nothing here reads a database or a session.
 *
 * Every input schema is STRICT: a key that is not on the list refuses the
 * whole call, it is never dropped in silence. That is how an assistant (or a
 * browser) cannot slip a `status`, a `published_at` or an `author_id` into a
 * call that was not meant to carry one.
 */

/** A slug: lowercase letters and digits in words joined by one hyphen. */
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** An idempotency key: what an assistant sends so a retry does not duplicate. */
export const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{8,120}$/;

export const BLOG_LIMITS = {
  title: 200,
  slug: 120,
  excerpt: 500,
  content: 60_000,
  /** CLAUDE.md, i18n: a title of at most 65 characters for search engines. */
  seoTitle: 65,
  /** CLAUDE.md, i18n: a description of at most 155. */
  seoDescription: 155,
  url: 1_000,
  coverAlt: 300,
  categoryName: 80,
  categorySlug: 80,
  authorName: 120,
  authorSlug: 80,
  authorRole: 120,
  authorBio: 2_000,
  authorCredentials: 500,
  authorLink: 500,
  authorLinks: 10,
} as const;

/** The two statuses a post has in phase 1. Scheduling and review come with phase 2. */
export const POST_STATUSES = ["draft", "published"] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

const slug = (max: number) => z.string().max(max).regex(SLUG_PATTERN);

/** Text that must say something: trimmed, and at least one character left. */
const required = (max: number) => z.string().trim().min(1).max(max);

/**
 * Text that may be left empty: trimmed, and an empty one is stored as NULL
 * (so a cleared field is a cleared column, never a column holding "").
 */
const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((value) => (value === "" ? null : value));

/** An address of an image or a page: https only, never `javascript:` or `data:`. */
const httpsUrl = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((value) => {
      try {
        return new URL(value).protocol === "https:";
      } catch {
        return false;
      }
    });

const optionalUrl = (max: number) =>
  z
    .union([httpsUrl(max), z.literal("")])
    .nullable()
    .transform((value) => (value === "" ? null : value));

/**
 * Every column of a post that a person or an assistant may write, each with
 * its limit. The keys are the columns' own names. Not here, on purpose:
 * `status` and `published_at` (only the panel's own schema below takes a
 * status), `author_id` (the account that created the post, decided by the
 * server) and `request_id` (only a creation takes one).
 */
const postColumns = {
  title: required(BLOG_LIMITS.title),
  slug: slug(BLOG_LIMITS.slug),
  title_es: optional(BLOG_LIMITS.title),
  slug_es: slug(BLOG_LIMITS.slug)
    .nullable()
    .or(z.literal("").transform(() => null)),
  excerpt: optional(BLOG_LIMITS.excerpt),
  excerpt_es: optional(BLOG_LIMITS.excerpt),
  content: optional(BLOG_LIMITS.content),
  content_es: optional(BLOG_LIMITS.content),
  seo_title: optional(BLOG_LIMITS.seoTitle),
  seo_description: optional(BLOG_LIMITS.seoDescription),
  seo_title_es: optional(BLOG_LIMITS.seoTitle),
  seo_description_es: optional(BLOG_LIMITS.seoDescription),
  cover_image_url: optionalUrl(BLOG_LIMITS.url),
  seo_og_image_url: optionalUrl(BLOG_LIMITS.url),
  cover_alt: optional(BLOG_LIMITS.coverAlt),
  cover_alt_es: optional(BLOG_LIMITS.coverAlt),
  category_id: z.uuid().nullable(),
  /** The public byline: a row of `blog_authors` that is switched on. */
  author_ref: z.uuid().nullable(),
};

/** The columns of a post the server module writes (and reads back to compare). */
export const POST_WRITABLE_COLUMNS = Object.keys(postColumns) as Array<
  keyof typeof postColumns
>;
export type PostColumn = (typeof POST_WRITABLE_COLUMNS)[number];

/** The panel's new post: the form, and the status the editor chose. */
export const panelPostCreateSchema = z.strictObject({
  ...postColumns,
  title_es: postColumns.title_es.optional(),
  slug_es: postColumns.slug_es.optional(),
  excerpt: postColumns.excerpt.optional(),
  excerpt_es: postColumns.excerpt_es.optional(),
  content: postColumns.content.optional(),
  content_es: postColumns.content_es.optional(),
  seo_title: postColumns.seo_title.optional(),
  seo_description: postColumns.seo_description.optional(),
  seo_title_es: postColumns.seo_title_es.optional(),
  seo_description_es: postColumns.seo_description_es.optional(),
  cover_image_url: postColumns.cover_image_url.optional(),
  seo_og_image_url: postColumns.seo_og_image_url.optional(),
  cover_alt: postColumns.cover_alt.optional(),
  cover_alt_es: postColumns.cover_alt_es.optional(),
  category_id: postColumns.category_id.optional(),
  author_ref: postColumns.author_ref.optional(),
  status: z.enum(POST_STATUSES),
});
export type PanelPostCreate = z.input<typeof panelPostCreateSchema>;

/**
 * An assistant's draft (`create_blog_draft`): both languages complete, as the
 * tool has always asked, never a status (it is always a draft), and an
 * optional idempotency key.
 */
export const draftCreateSchema = z.strictObject({
  title: required(BLOG_LIMITS.title),
  title_es: required(BLOG_LIMITS.title),
  slug: slug(BLOG_LIMITS.slug),
  slug_es: slug(BLOG_LIMITS.slug),
  excerpt: required(BLOG_LIMITS.excerpt),
  excerpt_es: required(BLOG_LIMITS.excerpt),
  content: required(BLOG_LIMITS.content),
  content_es: required(BLOG_LIMITS.content),
  category_id: z.uuid(),
  seo_title: optional(BLOG_LIMITS.seoTitle),
  seo_description: optional(BLOG_LIMITS.seoDescription),
  seo_title_es: optional(BLOG_LIMITS.seoTitle),
  seo_description_es: optional(BLOG_LIMITS.seoDescription),
  cover_image_url: postColumns.cover_image_url.optional(),
  seo_og_image_url: postColumns.seo_og_image_url.optional(),
  cover_alt: postColumns.cover_alt.optional(),
  cover_alt_es: postColumns.cover_alt_es.optional(),
  author_ref: postColumns.author_ref.optional(),
  request_id: z.string().regex(REQUEST_ID_PATTERN).optional(),
});
export type DraftCreate = z.input<typeof draftCreateSchema>;

/**
 * An edit: any of the columns, each optional; at least one must be sent. The
 * panel also sends a status; an assistant never can (`withStatus: false`).
 */
const postPatchColumns = Object.fromEntries(
  Object.entries(postColumns).map(([key, schema]) => [key, schema.optional()]),
) as { [K in PostColumn]: z.ZodOptional<(typeof postColumns)[K]> };

export const panelPostPatchSchema = z.strictObject({
  ...postPatchColumns,
  status: z.enum(POST_STATUSES).optional(),
});
export const assistantPostPatchSchema = z.strictObject(postPatchColumns);
export type PanelPostPatch = z.input<typeof panelPostPatchSchema>;
export type AssistantPostPatch = z.input<typeof assistantPostPatchSchema>;

/** A category: both names and both slugs, as the screen and the tool ask. */
export const categoryCreateSchema = z.strictObject({
  name: required(BLOG_LIMITS.categoryName),
  name_es: required(BLOG_LIMITS.categoryName),
  slug: slug(BLOG_LIMITS.categorySlug),
  slug_es: slug(BLOG_LIMITS.categorySlug),
});
export const categoryPatchSchema = categoryCreateSchema.partial();
export type CategoryInput = z.input<typeof categoryCreateSchema>;

/** A byline. Every text optional but the name and the slug. */
export const authorSchema = z.strictObject({
  name: required(BLOG_LIMITS.authorName),
  slug: slug(BLOG_LIMITS.authorSlug),
  role_en: optional(BLOG_LIMITS.authorRole),
  role_es: optional(BLOG_LIMITS.authorRole),
  bio_en: optional(BLOG_LIMITS.authorBio),
  bio_es: optional(BLOG_LIMITS.authorBio),
  credentials: optional(BLOG_LIMITS.authorCredentials),
  photo_url: optionalUrl(BLOG_LIMITS.url),
  same_as: z
    .array(httpsUrl(BLOG_LIMITS.authorLink))
    .max(BLOG_LIMITS.authorLinks)
    .refine((links) => new Set(links).size === links.length),
  profile_id: z.uuid().nullable(),
  active: z.boolean(),
});
export const authorPatchSchema = authorSchema.partial();
export type AuthorInput = z.input<typeof authorSchema>;

/** A byline as the post editor lists it. */
export type AuthorSummary = {
  id: string;
  name: string;
  slug: string;
  role_en: string | null;
  role_es: string | null;
  active: boolean;
};

/** A byline as the administrators' screen edits it. */
export type AuthorRow = AuthorSummary & {
  bio_en: string | null;
  bio_es: string | null;
  credentials: string | null;
  photo_url: string | null;
  same_as: string[];
  profile_id: string | null;
  updated_at: string;
};

/**
 * Every way a blog call can be refused or fail, as keys the screen translates
 * and the assistant's tools turn into a sentence. Never the database's text.
 */
export const BLOG_ERRORS = [
  "forbidden",
  "invalid",
  "nothing_to_change",
  "not_found",
  "slug_taken",
  "slug_locked",
  "unknown_category",
  "unknown_author",
  "unknown_profile",
  "in_use",
  "changed",
  "unreadable",
  "failed",
  "timeout",
] as const;
export type BlogError = (typeof BLOG_ERRORS)[number];

/** A refusal; `field` names the first field that was wrong, when one was. */
export type BlogFailure = { ok: false; error: BlogError; field?: string };
export type BlogReply<T extends object = object> =
  ({ ok: true } & T) | BlogFailure;

/** The first field a Zod error is about, as the screen names its inputs. */
export function firstField(error: z.ZodError): string | undefined {
  const path = error.issues[0]?.path;
  return path && path.length > 0 ? String(path[0]) : undefined;
}

/**
 * A slug as typed in the panel (which keeps a hyphen at the end while one is
 * typing), made into what the server accepts: no hyphen at either end, never
 * two in a row.
 */
export function cleanSlug(text: string): string {
  return text
    .trim()
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * The panel's slug from what was typed: lower case, no accents, words joined
 * by single hyphens, none at either end. The server refuses anything else.
 */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
