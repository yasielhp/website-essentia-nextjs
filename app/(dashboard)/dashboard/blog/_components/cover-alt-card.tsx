"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import { INPUT_CLASS } from "@/constants/form-styles";
import { BLOG_LIMITS } from "@/lib/blog/schema";

/** The alternative text of the cover, in both languages, in the post editor. */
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
