import { useTranslations } from "next-intl";

/**
 * The head of the gifts page, with the source document's words (page 5): the
 * headline, the line in bold and the paragraph. Set over the steps the way the
 * booking page sets its own heading.
 */
export function GiftsHeader() {
  const t = useTranslations("gifts.header");
  return (
    <div className="mb-8 flex flex-col gap-2">
      <h1 className="font-display text-petroleum-700 text-4xl text-balance md:text-5xl">
        {t("title")}
      </h1>
      <p className="text-petroleum-700">
        {/* `font-medium` is the heaviest weight the site loads. */}
        <strong className="font-medium">{t("tagline")}</strong>
      </p>
      <p className="text-petroleum-400">{t("body")}</p>
    </div>
  );
}
