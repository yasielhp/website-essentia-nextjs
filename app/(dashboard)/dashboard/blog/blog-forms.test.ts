import { describe, expect, test } from "bun:test";
import { createTranslator } from "next-intl";
import en from "../../../../messages/en/dashboard.json";
import es from "../../../../messages/es/dashboard.json";
import { BLOG_ERRORS } from "@/lib/blog/schema";
import { blogErrorText, BLOG_FIELD_NAMES } from "./_lib/blog-errors";
import {
  columnsOf,
  init as editInit,
  reducer as editReducer,
  savePatch,
  slugLocked,
  type PostFields,
} from "./[id]/form-state";
import { createPayload, init as newInit } from "./new/form-state";
import {
  authorPayload,
  EMPTY_AUTHOR_FORM,
  formOf,
  linksOf,
} from "./authors/author-form";

/**
 * What the blog's screens send to the server, as plain functions: an edit
 * sends only what changed since the post was read (so a field nobody touched
 * is neither sent nor judged again), the slugs of a published post are drawn
 * fixed, and every refusal of the server has words in both languages.
 */

const LOADED: PostFields = {
  title: "Published",
  slug: "published-post",
  excerpt: "",
  content: "Body",
  titleEs: "Publicada",
  slugEs: "",
  excerptEs: "",
  contentEs: "Cuerpo",
  coverImageUrl: "https://cdn.example.org/a.webp",
  categoryId: "c1",
  status: "published",
  publishedAt: "2026-12-01T10:00:00.000Z",
  seoTitle:
    "A title that was always too long for search engines, far past sixty-five",
  seoDescription: "",
  seoTitleEs: "",
  seoDescriptionEs: "",
  authorRef: "",
  coverAlt: "",
  coverAltEs: "",
};

const loaded = () => editReducer(editInit, { type: "LOADED", post: LOADED });
const set = (state: ReturnType<typeof loaded>, field: string, value: string) =>
  editReducer(state, { type: "SET", field, value });

describe("an edit sends only what changed", () => {
  test("nothing touched is nothing sent, even a value the server would refuse today", () => {
    expect(savePatch(loaded())).toEqual({});
  });

  test("a field changed is sent alone, an emptied one as null", () => {
    let state = set(loaded(), "excerpt", "Now it has one");
    state = set(state, "contentEs", "   ");
    expect(savePatch(state)).toEqual({
      excerpt: "Now it has one",
      content_es: null,
    });
  });

  test("a new cover is also the sharing image; the byline and the alternative texts go as columns", () => {
    let state = set(
      loaded(),
      "coverImageUrl",
      "https://cdn.example.org/b.webp",
    );
    state = set(state, "authorRef", "a1");
    state = set(state, "coverAlt", "Hands on a back");
    expect(savePatch(state)).toEqual({
      cover_image_url: "https://cdn.example.org/b.webp",
      seo_og_image_url: "https://cdn.example.org/b.webp",
      author_ref: "a1",
      cover_alt: "Hands on a back",
    });
  });

  test("the status goes only when the editor changed it", () => {
    const state = editReducer(loaded(), { type: "SET_STATUS", value: "draft" });
    expect(savePatch(state)).toEqual({ status: "draft" });
  });

  test("a slug typed with a hyphen at the end is cleaned before it goes", () => {
    const draft = editReducer(editInit, {
      type: "LOADED",
      post: { ...LOADED, status: "draft" },
    });
    expect(savePatch(set(draft, "slug", "a-new-slug-"))).toEqual({
      slug: "a-new-slug",
    });
  });

  test("the slugs of a published post are fixed, but a Spanish one can be given when it had none", () => {
    const state = loaded();
    expect(slugLocked(state, "slug")).toBe(true);
    expect(slugLocked(state, "slugEs")).toBe(false);
    const withEs = editReducer(editInit, {
      type: "LOADED",
      post: { ...LOADED, slugEs: "publicada" },
    });
    expect(slugLocked(withEs, "slugEs")).toBe(true);
    const draft = editReducer(editInit, {
      type: "LOADED",
      post: { ...LOADED, status: "draft" },
    });
    expect(slugLocked(draft, "slug")).toBe(false);
  });

  test("the columns are the server's names", () => {
    expect(Object.keys(columnsOf(LOADED)).sort()).toEqual(
      [
        "author_ref",
        "category_id",
        "content",
        "content_es",
        "cover_alt",
        "cover_alt_es",
        "cover_image_url",
        "excerpt",
        "excerpt_es",
        "seo_description",
        "seo_description_es",
        "seo_title",
        "seo_title_es",
        "slug",
        "slug_es",
        "title",
        "title_es",
      ].sort(),
    );
  });
});

describe("a new post", () => {
  test("sends every column, empty ones as null, the cover as the sharing image, and the status chosen", () => {
    const payload = createPayload({
      ...newInit,
      title: " New ",
      slug: "new-",
      coverImageUrl: "https://cdn.example.org/a.webp",
      authorRef: "a1",
      status: "published",
    });
    expect(payload).toMatchObject({
      title: "New",
      slug: "new",
      excerpt: null,
      cover_image_url: "https://cdn.example.org/a.webp",
      seo_og_image_url: "https://cdn.example.org/a.webp",
      author_ref: "a1",
      category_id: null,
      status: "published",
    });
  });
});

describe("a byline's form", () => {
  test("one link per line, blanks dropped; empty texts as null", () => {
    expect(linksOf(" https://a.org \n\n https://b.org\r\n")).toEqual([
      "https://a.org",
      "https://b.org",
    ]);
    expect(
      authorPayload({
        ...EMPTY_AUTHOR_FORM,
        name: " Ana ",
        slug: "ana-",
        sameAs: "https://a.org",
      }),
    ).toEqual({
      name: "Ana",
      slug: "ana",
      role_en: null,
      role_es: null,
      bio_en: null,
      bio_es: null,
      credentials: null,
      photo_url: null,
      same_as: ["https://a.org"],
      profile_id: null,
      active: true,
    });
  });

  test("a row read back fills the form as it was", () => {
    const form = formOf({
      id: "a1",
      name: "Ana",
      slug: "ana",
      role_en: "Physio",
      role_es: null,
      active: false,
      bio_en: null,
      bio_es: "Bio",
      credentials: null,
      photo_url: null,
      same_as: ["https://a.org", "https://b.org"],
      profile_id: null,
      updated_at: "2026-12-10T00:00:00Z",
    });
    expect(form).toMatchObject({
      roleEn: "Physio",
      roleEs: "",
      bioEs: "Bio",
      sameAs: "https://a.org\nhttps://b.org",
      active: false,
    });
  });
});

describe("every refusal of the server has words, in both languages", () => {
  for (const [locale, messages] of Object.entries({ es, en })) {
    const t = createTranslator({
      locale,
      messages: { dashboard: messages },
      namespace: "dashboard.blog",
      onError: (error) => {
        throw error;
      },
    }) as unknown as (key: string, values?: Record<string, string>) => string;

    test(`${locale}: each error key, and each field a refusal can name`, () => {
      for (const error of BLOG_ERRORS) {
        expect(blogErrorText(t, { ok: false, error }).trim()).not.toBe("");
      }
      for (const field of BLOG_FIELD_NAMES) {
        const text = blogErrorText(t, { ok: false, error: "invalid", field });
        expect(text).not.toContain("{field}");
        expect(text).toContain(t(`fieldNames.${field}`));
      }
    });
  }

  test("the blog's own words exist in both languages, key for key", () => {
    const keys = (value: unknown, prefix = ""): string[] =>
      value && typeof value === "object"
        ? Object.entries(value).flatMap(([k, v]) => keys(v, `${prefix}${k}.`))
        : [prefix.slice(0, -1)];
    expect(keys(es.blog).sort()).toEqual(keys(en.blog).sort());
    expect(keys(es.settings.blogAutomation).sort()).toEqual(
      keys(en.settings.blogAutomation).sort(),
    );
    expect(es.breadcrumbs.leaves.authors).toBe("Firmas");
    expect(en.breadcrumbs.leaves.authors).toBe("Authors");
  });
});
