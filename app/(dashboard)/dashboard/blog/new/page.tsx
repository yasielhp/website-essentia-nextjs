"use client";

import { useEffect, useReducer, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { insforge } from "@/lib/insforge";
import { createBlogPost } from "@/actions/blog";
import { getAccessToken } from "@/lib/client-session";
import { notifySuccess } from "@/lib/feedback";
import { Button } from "@/components/ui/button";
import { blogErrorText } from "../_lib/blog-errors";
import { BylineCard, CoverAltCard } from "../_components/byline-cards";
import { useBlogAuthors } from "../_components/use-blog-authors";
import { PostEditor } from "./post-editor";
import { PostSidebar } from "./post-sidebar";
import { createPayload, init, reducer, type Category } from "./form-state";

/**
 * A new post. The categories are read from the browser (a public read); the
 * post is WRITTEN by the server (`createBlogPost`), which checks who is asking,
 * validates the form, logs the action and keeps the post's history: the
 * browser no longer writes `blog_posts`.
 */
export default function NewPostPage() {
  const t = useTranslations("dashboard.blog.form");
  const tBlog = useTranslations("dashboard.blog");
  const tToasts = useTranslations("dashboard.toasts");
  const tCommon = useTranslations("dashboard.common");
  const { push } = useRouter();
  const [state, dispatch] = useReducer(reducer, init);
  const [categories, setCategories] = useState<Category[]>([]);
  const authors = useBlogAuthors();
  const working = useRef(false);
  const { saving, error, title, slug } = state;

  useEffect(() => {
    insforge.database
      .from("blog_categories")
      .select("id, name")
      .order("name")
      .then(({ data }) => setCategories((data as Category[] | null) ?? []));
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (working.current) return;
    if (!title.trim() || !slug.trim()) {
      dispatch({ type: "ERROR", msg: tBlog("errors.invalid") });
      return;
    }
    working.current = true;
    dispatch({ type: "SAVING" });
    try {
      const reply = await createBlogPost(
        getAccessToken(),
        createPayload(state),
      );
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

  return (
    <div className="px-6 py-8 lg:px-10">
      <form onSubmit={(e) => void handleSave(e)} noValidate>
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <h1 className="font-display text-petroleum-700 text-3xl">
            {t("title")}
          </h1>
          <div className="flex items-center gap-3">
            <Button variant="outline" size="md" href="/dashboard/blog">
              {tCommon("cancel")}
            </Button>
            <Button type="submit" variant="solid" size="md" disabled={saving}>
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
          <PostEditor state={state} dispatch={dispatch} />

          {/* Sidebar — 1/3 */}
          <div className="space-y-6">
            <PostSidebar
              state={state}
              dispatch={dispatch}
              categories={categories}
            />
            <BylineCard
              authors={authors.authors}
              loading={authors.loading}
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
              disabled={saving}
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
    </div>
  );
}
