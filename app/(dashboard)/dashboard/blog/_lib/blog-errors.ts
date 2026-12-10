import type { BlogFailure } from "@/lib/blog/schema";

/**
 * A refusal of the blog's server module, in the words of the dashboard
 * (`dashboard.blog.errors.*`). PURE: the screens hand in their translator, so
 * this can be tested without one. Never the database's text: the module
 * answers keys only.
 */

/** The fields whose name the dashboard knows (`dashboard.blog.fieldNames.*`). */
export const BLOG_FIELD_NAMES = [
  "title",
  "title_es",
  "slug",
  "slug_es",
  "excerpt",
  "excerpt_es",
  "content",
  "content_es",
  "seo_title",
  "seo_description",
  "seo_title_es",
  "seo_description_es",
  "cover_image_url",
  "seo_og_image_url",
  "cover_alt",
  "cover_alt_es",
  "category_id",
  "author_ref",
  "status",
  "name",
  "name_es",
  "role_en",
  "role_es",
  "bio_en",
  "bio_es",
  "credentials",
  "photo_url",
  "same_as",
  "profile_id",
  "active",
  "id",
] as const;

type Translate = (key: string, values?: Record<string, string>) => string;

/** `t` is `useTranslations("dashboard.blog")`. */
export function blogErrorText(t: Translate, failure: BlogFailure): string {
  if (failure.error === "invalid" && failure.field) {
    const known = (BLOG_FIELD_NAMES as readonly string[]).includes(
      failure.field,
    );
    return t("errors.invalidField", {
      field: known ? t(`fieldNames.${failure.field}`) : failure.field,
    });
  }
  return t(`errors.${failure.error}`);
}
