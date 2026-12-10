"use client";

import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { langTabs } from "@/lib/dashboard-lang";
import { type Dispatch } from "react";
import { useTranslations } from "next-intl";
import { ImageUpload } from "@/components/ui/image-upload";
import { INPUT_CLASS, SELECT_CLASS } from "@/constants/form-styles";
import { BLOG_LIMITS } from "@/lib/blog/schema";
import type { Action, Category, FormState } from "./form-state";

/**
 * Everything about the post that is not the post: whether it is published, its
 * cover, its category, and what a search engine is told about it.
 */
export function PostSidebar({
  state,
  dispatch,
  categories,
  lang,
  setLang,
}: {
  state: FormState;
  dispatch: Dispatch<Action>;
  categories: Category[];
  lang: "en" | "es";
  setLang: (lang: "en" | "es") => void;
}) {
  const t = useTranslations("dashboard.blog.detail");
  const locale = useDashboardLocale();
  const tForm = useTranslations("dashboard.blog.form");
  const tStatus = useTranslations("dashboard.blog.status");
  const tCommon = useTranslations("dashboard.common");
  const tBlog = useTranslations("dashboard.blog");
  const {
    loading,
    saving,
    title,
    titleEs,
    coverImageUrl,
    categoryId,
    status,
    seoTitle,
    seoDescription,
    seoTitleEs,
    seoDescriptionEs,
  } = state;

  function set(field: string, value: string) {
    dispatch({ type: "SET", field, value });
  }

  return (
    <div className="space-y-6">
      {/* Status */}
      <div className="border-sand-200 rounded-2xl border bg-white p-6">
        <h2 className="text-petroleum-500 mb-4 text-sm font-semibold">
          {tForm("sections.status")}
        </h2>
        {loading ? (
          <div className="bg-sand-100 h-12 animate-pulse rounded-xl" />
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {(["draft", "published"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => dispatch({ type: "SET_STATUS", value: s })}
                disabled={saving}
                className={`rounded-xl border px-3 py-2.5 text-sm font-medium transition-colors ${status === s ? "border-petroleum-400 bg-petroleum-50 text-petroleum-700" : "border-sand-200 text-petroleum-400 hover:border-sand-300 hover:bg-sand-50"}`}
              >
                {tStatus(s)}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Featured image */}
      <div className="border-sand-200 rounded-2xl border bg-white p-6">
        <h2 className="text-petroleum-500 mb-4 text-sm font-semibold">
          {tForm("sections.featuredImage")}
        </h2>
        {loading ? (
          <div className="bg-sand-100 h-32 animate-pulse rounded-xl" />
        ) : (
          <ImageUpload
            apiEndpoint="/api/blog/upload"
            folder="covers"
            value={coverImageUrl || undefined}
            onChange={(url) => set("coverImageUrl", url)}
          />
        )}
      </div>

      {/* Category */}
      <div className="border-sand-200 rounded-2xl border bg-white p-6">
        <h2 className="text-petroleum-500 mb-4 text-sm font-semibold">
          {tForm("sections.category")}
        </h2>
        {loading ? (
          <div className="bg-sand-100 h-11 animate-pulse rounded-xl" />
        ) : (
          <select
            value={categoryId}
            onChange={(e) => set("categoryId", e.target.value)}
            disabled={saving}
            className={SELECT_CLASS}
            aria-label={tForm("sections.category")}
          >
            <option value="">{tForm("noCategory")}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* SEO tabs */}
      <div className="border-sand-200 rounded-2xl border bg-white p-6">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-petroleum-500 text-sm font-semibold">
            {t("sections.seo")}
          </h2>
          <div className="bg-sand-100 flex gap-1 rounded-lg p-1">
            {langTabs(locale).map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => setLang(l)}
                className={[
                  "rounded-md px-3 py-1 text-xs font-semibold tracking-wide uppercase transition-colors",
                  lang === l
                    ? "text-petroleum-700 bg-white shadow-sm"
                    : "text-petroleum-400 hover:text-petroleum-600",
                ].join(" ")}
              >
                {l === "en" ? tCommon("english") : tCommon("spanish")}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-4">
          {lang === "en" ? (
            <>
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="post-meta-title"
                  className="text-petroleum-500 text-xs font-medium"
                >
                  {t("fields.metaTitle")}
                </label>
                {loading ? (
                  <div className="bg-sand-100 h-11 animate-pulse rounded-xl" />
                ) : (
                  <>
                    <input
                      id="post-meta-title"
                      type="text"
                      value={seoTitle}
                      onChange={(e) => set("seoTitle", e.target.value)}
                      placeholder={title}
                      disabled={saving}
                      className={INPUT_CLASS}
                    />
                    <p
                      className={`text-xs ${seoTitle.length > BLOG_LIMITS.seoTitle ? "text-red-600" : "text-petroleum-400"}`}
                    >
                      {tBlog("seoCount", {
                        count: String(seoTitle.length),
                        max: String(BLOG_LIMITS.seoTitle),
                      })}
                    </p>
                  </>
                )}
              </div>
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="post-meta-description"
                  className="text-petroleum-500 text-xs font-medium"
                >
                  {t("fields.metaDescription")}
                </label>
                {loading ? (
                  <div className="bg-sand-100 h-20 animate-pulse rounded-xl" />
                ) : (
                  <>
                    <textarea
                      id="post-meta-description"
                      value={seoDescription}
                      onChange={(e) => set("seoDescription", e.target.value)}
                      rows={3}
                      disabled={saving}
                      className={`${INPUT_CLASS} resize-none`}
                    />
                    <p
                      className={`text-xs ${seoDescription.length > BLOG_LIMITS.seoDescription ? "text-red-600" : "text-petroleum-400"}`}
                    >
                      {tBlog("seoCount", {
                        count: String(seoDescription.length),
                        max: String(BLOG_LIMITS.seoDescription),
                      })}
                    </p>
                  </>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="post-meta-title-es"
                  className="text-petroleum-500 text-xs font-medium"
                >
                  {t("fields.metaTitle")}
                </label>
                {loading ? (
                  <div className="bg-sand-100 h-11 animate-pulse rounded-xl" />
                ) : (
                  <>
                    <input
                      id="post-meta-title-es"
                      type="text"
                      value={seoTitleEs}
                      onChange={(e) => set("seoTitleEs", e.target.value)}
                      placeholder={titleEs}
                      disabled={saving}
                      className={INPUT_CLASS}
                    />
                    <p
                      className={`text-xs ${seoTitleEs.length > BLOG_LIMITS.seoTitle ? "text-red-600" : "text-petroleum-400"}`}
                    >
                      {tBlog("seoCount", {
                        count: String(seoTitleEs.length),
                        max: String(BLOG_LIMITS.seoTitle),
                      })}
                    </p>
                  </>
                )}
              </div>
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="post-meta-description-es"
                  className="text-petroleum-500 text-xs font-medium"
                >
                  {t("fields.metaDescription")}
                </label>
                {loading ? (
                  <div className="bg-sand-100 h-20 animate-pulse rounded-xl" />
                ) : (
                  <>
                    <textarea
                      id="post-meta-description-es"
                      value={seoDescriptionEs}
                      onChange={(e) => set("seoDescriptionEs", e.target.value)}
                      rows={3}
                      disabled={saving}
                      className={`${INPUT_CLASS} resize-none`}
                    />
                    <p
                      className={`text-xs ${seoDescriptionEs.length > BLOG_LIMITS.seoDescription ? "text-red-600" : "text-petroleum-400"}`}
                    >
                      {tBlog("seoCount", {
                        count: String(seoDescriptionEs.length),
                        max: String(BLOG_LIMITS.seoDescription),
                      })}
                    </p>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
