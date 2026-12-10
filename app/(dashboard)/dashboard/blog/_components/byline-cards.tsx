"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import { INPUT_CLASS, SELECT_CLASS } from "@/constants/form-styles";
import { BLOG_LIMITS, type AuthorSummary } from "@/lib/blog/schema";

/**
 * Two cards of the post editor, new and edit alike: the byline (the real
 * person the post is signed by, from `blog_authors`) and the alternative text
 * of the cover in both languages. The values are the form's; these only draw
 * them and report a change.
 *
 * The byline lists the authors who are switched on. One that was switched off
 * after the post got her stays selected and is named as switched off, so
 * saving the post does not clear it by accident; she cannot be chosen again.
 */
export function BylineCard({
  authors,
  loading,
  failed,
  value,
  disabled,
  onChange,
}: {
  authors: AuthorSummary[];
  loading: boolean;
  failed: boolean;
  /** The author's id, or "" for none. */
  value: string;
  disabled: boolean;
  onChange: (authorId: string) => void;
}) {
  const t = useTranslations("dashboard.blog.byline");
  const id = useId();
  const current = authors.find((a) => a.id === value);
  const choices = authors.filter((a) => a.active || a.id === value);

  return (
    <div className="border-sand-200 rounded-2xl border bg-white p-6">
      <h2 className="text-petroleum-500 mb-1 text-sm font-semibold">
        <label htmlFor={id}>{t("heading")}</label>
      </h2>
      <p className="text-petroleum-400 mb-4 text-xs">{t("hint")}</p>
      {loading ? (
        <div className="bg-sand-100 h-11 animate-pulse rounded-xl" />
      ) : (
        <select
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          // A list that could not be read is not offered: the post keeps
          // the byline it has.
          disabled={disabled || failed}
          className={SELECT_CLASS}
        >
          <option value="">{t("none")}</option>
          {value && !current && <option value={value}>{value}</option>}
          {choices.map((author) => (
            <option key={author.id} value={author.id}>
              {author.active
                ? author.name
                : t("inactive", { name: author.name })}
            </option>
          ))}
        </select>
      )}
      {failed && (
        <p role="alert" className="mt-2 text-xs text-red-600">
          {t("loadFailed")}
        </p>
      )}
    </div>
  );
}

export function CoverAltCard({
  en,
  es,
  disabled,
  onChange,
}: {
  en: string;
  es: string;
  disabled: boolean;
  onChange: (language: "en" | "es", value: string) => void;
}) {
  const t = useTranslations("dashboard.blog.coverAlt");
  const id = useId();
  return (
    <div className="border-sand-200 rounded-2xl border bg-white p-6">
      <h2 className="text-petroleum-500 mb-1 text-sm font-semibold">
        {t("heading")}
      </h2>
      <p className="text-petroleum-400 mb-4 text-xs">
        {t("hint", { max: String(BLOG_LIMITS.coverAlt) })}
      </p>
      <div className="space-y-4">
        {(["en", "es"] as const).map((language) => (
          <div key={language} className="flex flex-col gap-1.5">
            <label
              htmlFor={`${id}-${language}`}
              className="text-petroleum-500 text-xs font-medium"
            >
              {t(language)}
            </label>
            <textarea
              id={`${id}-${language}`}
              value={language === "en" ? en : es}
              onChange={(e) => onChange(language, e.target.value)}
              maxLength={BLOG_LIMITS.coverAlt}
              rows={2}
              disabled={disabled}
              className={`${INPUT_CLASS} resize-none`}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
