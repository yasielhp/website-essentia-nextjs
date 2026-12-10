"use client";

import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { useEffect, useReducer, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { notifySuccess } from "@/lib/feedback";
import { deleteBlogPost, updateBlogPost } from "@/actions/blog";
import { getAccessToken } from "@/lib/client-session";
import { insforge } from "@/lib/insforge";
import { Button } from "@/components/ui/button";
import { IconTrash } from "@/components/ui/icons";
import { blogErrorText } from "../_lib/blog-errors";
import { BylineCard, CoverAltCard } from "../_components/byline-cards";
import { useBlogAuthors } from "../_components/use-blog-authors";
import { PostEditor } from "./post-editor";
import { PostSidebar } from "./post-sidebar";
import { init, reducer, savePatch, type Category } from "./form-state";

/**
 * One post: read from the browser (the team's read of `blog_posts`), WRITTEN
 * by the server (`updateBlogPost`, `deleteBlogPost`), which checks who is
 * asking, validates, logs the action and keeps the post's history. A save
 * sends only what changed since the post was read.
 */
export default function EditPostPage() {
  const tToasts = useTranslations("dashboard.toasts");
  const t = useTranslations("dashboard.blog.detail");
  const tBlog = useTranslations("dashboard.blog");
  const tCommon = useTranslations("dashboard.common");
  const { id } = useParams<{ id: string }>();
  const { push } = useRouter();
  const [state, dispatch] = useReducer(reducer, init);
  const [categories, setCategories] = useState<Category[]>([]);
  const authors = useBlogAuthors();
  const locale = useDashboardLocale();
  const [lang, setLang] = useState<"en" | "es">(locale);
  const working = useRef(false);
  const { loading, saving, deleting, confirmDelete, notFound, error } = state;
  const { title, slug, titleEs, slugEs } = state;

  useEffect(() => {
    Promise.all([
      insforge.database
        .from("blog_posts")
        .select(
          "title, slug, slug_es, excerpt, content, title_es, excerpt_es, content_es, cover_image_url, category_id, status, published_at, seo_title, seo_description, seo_title_es, seo_description_es, author_ref, cover_alt, cover_alt_es",
        )
        .eq("id", id)
        .single(),
      insforge.database
        .from("blog_categories")
        .select("id, name")
        .order("name"),
    ]).then(([{ data: post }, { data: cats }]) => {
      setCategories((cats as Category[] | null) ?? []);
      if (!post) {
        dispatch({ type: "NOT_FOUND" });
        return;
      }
      const p = post as {
        title: string;
        slug: string;
        excerpt: string | null;
        content: string | null;
        title_es: string | null;
        slug_es: string | null;
        excerpt_es: string | null;
        content_es: string | null;
        cover_image_url: string | null;
        category_id: string | null;
        status: "draft" | "published";
        published_at: string | null;
        seo_title: string | null;
        seo_description: string | null;
        seo_title_es: string | null;
        seo_description_es: string | null;
        author_ref: string | null;
        cover_alt: string | null;
        cover_alt_es: string | null;
      };
      dispatch({
        type: "LOADED",
        post: {
          title: p.title,
          slug: p.slug,
          excerpt: p.excerpt ?? "",
          content: p.content ?? "",
          titleEs: p.title_es ?? "",
          slugEs: p.slug_es ?? "",
          excerptEs: p.excerpt_es ?? "",
          contentEs: p.content_es ?? "",
          coverImageUrl: p.cover_image_url ?? "",
          categoryId: p.category_id ?? "",
          status: p.status,
          publishedAt: p.published_at,
          seoTitle: p.seo_title ?? "",
          seoDescription: p.seo_description ?? "",
          seoTitleEs: p.seo_title_es ?? "",
          seoDescriptionEs: p.seo_description_es ?? "",
          authorRef: p.author_ref ?? "",
          coverAlt: p.cover_alt ?? "",
          coverAltEs: p.cover_alt_es ?? "",
        },
      });
    });
  }, [id]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (working.current) return;
    if (!title.trim() || !slug.trim() || !titleEs.trim() || !slugEs.trim()) {
      dispatch({ type: "ERROR", msg: tBlog("errors.invalid") });
      return;
    }
    const patch = savePatch(state);
    if (Object.keys(patch).length === 0) {
      push("/dashboard/blog");
      return;
    }
    working.current = true;
    dispatch({ type: "SAVING" });
    try {
      const reply = await updateBlogPost(getAccessToken(), id, patch);
      if (!reply.ok) {
        dispatch({ type: "ERROR", msg: blogErrorText(tBlog, reply) });
        return;
      }
      notifySuccess(tToasts("postSaved"));
      push("/dashboard/blog");
    } catch {
      dispatch({ type: "ERROR", msg: t("errors.saveFailed") });
    } finally {
      working.current = false;
    }
  }

  async function handleDelete() {
    if (working.current) return;
    working.current = true;
    dispatch({ type: "DELETING" });
    try {
      const reply = await deleteBlogPost(getAccessToken(), id);
      if (!reply.ok) {
        dispatch({ type: "CONFIRM_DELETE", open: false });
        dispatch({ type: "ERROR", msg: blogErrorText(tBlog, reply) });
        return;
      }
      notifySuccess(tToasts("postDeleted"));
      push("/dashboard/blog");
    } catch {
      dispatch({ type: "CONFIRM_DELETE", open: false });
      dispatch({ type: "ERROR", msg: tBlog("errors.failed") });
    } finally {
      working.current = false;
    }
  }

  if (notFound)
    return (
      <div className="text-petroleum-400 flex flex-col items-center justify-center py-24 text-sm">
        {t("notFound")}
      </div>
    );

  return (
    <div className="px-6 py-8 lg:px-10">
      <form onSubmit={(e) => void handleSave(e)} noValidate>
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <h1 className="font-display text-petroleum-700 text-3xl">
            {t("title")}
          </h1>
          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant="outline-danger"
              size="md"
              onClick={() => dispatch({ type: "CONFIRM_DELETE", open: true })}
              disabled={loading}
              className="gap-1.5"
            >
              <IconTrash /> {t("delete")}
            </Button>
            <Button variant="outline" size="md" href="/dashboard/blog">
              {tCommon("cancel")}
            </Button>
            <Button
              type="submit"
              variant="solid"
              size="md"
              disabled={saving || loading}
            >
              {saving ? t("saving") : t("save")}
            </Button>
          </div>
        </div>

        {error && (
          <p
            role="alert"
            className="mb-6 rounded-xl bg-red-100 px-4 py-3 text-sm text-red-600"
          >
            {error}
          </p>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <PostEditor
            state={state}
            dispatch={dispatch}
            lang={lang}
            setLang={setLang}
          />

          <div className="space-y-6">
            <PostSidebar
              state={state}
              dispatch={dispatch}
              categories={categories}
              lang={lang}
              setLang={setLang}
            />
            <BylineCard
              authors={authors.authors}
              loading={loading || authors.loading}
              failed={authors.failed}
              value={state.authorRef}
              disabled={saving}
              onChange={(value) =>
                dispatch({ type: "SET", field: "authorRef", value })
              }
            />
            <CoverAltCard
              en={state.coverAlt}
              es={state.coverAltEs}
              disabled={saving || loading}
              onChange={(language, value) =>
                dispatch({
                  type: "SET",
                  field: language === "en" ? "coverAlt" : "coverAltEs",
                  value,
                })
              }
            />
          </div>
        </div>
      </form>

      {/* Delete confirmation */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-5">
          <div className="flex w-full max-w-sm flex-col gap-4 rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex flex-col gap-1">
              <h3 className="font-display text-petroleum-700 text-xl">
                {t("deleteDialog.title")}
              </h3>
              <p className="text-petroleum-400 text-sm">
                {t("deleteDialog.body")}
              </p>
            </div>
            <div className="flex flex-col gap-2">
              <Button
                variant="danger"
                size="md"
                onClick={() => void handleDelete()}
                disabled={deleting}
                className="w-full"
              >
                {deleting
                  ? t("deleteDialog.deleting")
                  : t("deleteDialog.confirm")}
              </Button>
              <Button
                variant="outline"
                size="md"
                onClick={() =>
                  dispatch({ type: "CONFIRM_DELETE", open: false })
                }
                disabled={deleting}
                className="w-full"
              >
                {tCommon("cancel")}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
