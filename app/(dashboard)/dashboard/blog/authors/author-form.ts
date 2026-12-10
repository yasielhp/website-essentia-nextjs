import { cleanSlug, type AuthorRow } from "@/lib/blog/schema";

/**
 * The byline form, as text the inputs hold, and what it sends. PURE: the
 * screen draws it, a test reads it. The server (`app/lib/blog/authors.ts`)
 * judges it all again with its strict schema.
 */
export type AuthorForm = {
  name: string;
  slug: string;
  roleEn: string;
  roleEs: string;
  bioEn: string;
  bioEs: string;
  credentials: string;
  photoUrl: string;
  /** One address per line. */
  sameAs: string;
  profileId: string;
  active: boolean;
};

export const EMPTY_AUTHOR_FORM: AuthorForm = {
  name: "",
  slug: "",
  roleEn: "",
  roleEs: "",
  bioEn: "",
  bioEs: "",
  credentials: "",
  photoUrl: "",
  sameAs: "",
  profileId: "",
  active: true,
};

export function formOf(row: AuthorRow): AuthorForm {
  return {
    name: row.name,
    slug: row.slug,
    roleEn: row.role_en ?? "",
    roleEs: row.role_es ?? "",
    bioEn: row.bio_en ?? "",
    bioEs: row.bio_es ?? "",
    credentials: row.credentials ?? "",
    photoUrl: row.photo_url ?? "",
    sameAs: row.same_as.join("\n"),
    profileId: row.profile_id ?? "",
    active: row.active,
  };
}

/** The lines of the links field that hold something. */
export function linksOf(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/** What `createBlogAuthor` / `updateBlogAuthor` receive: every field, empty ones as null. */
export function authorPayload(form: AuthorForm): Record<string, unknown> {
  const text = (value: string) => value.trim() || null;
  return {
    name: form.name.trim(),
    slug: cleanSlug(form.slug),
    role_en: text(form.roleEn),
    role_es: text(form.roleEs),
    bio_en: text(form.bioEn),
    bio_es: text(form.bioEs),
    credentials: text(form.credentials),
    photo_url: text(form.photoUrl),
    same_as: linksOf(form.sameAs),
    profile_id: text(form.profileId),
    active: form.active,
  };
}
