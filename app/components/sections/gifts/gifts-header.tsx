import { useTranslations } from "next-intl";
import { Button } from "@components/ui/button";

/**
 * The head of the gifts page, with the source document's words (page 5): the
 * headline, the line in bold, the paragraph and the button that takes the
 * visitor down to the cards. With nothing to choose from the button has
 * nowhere to go, so it is left out.
 */
export function GiftsHeader({ hasTreatments }: { hasTreatments: boolean }) {
  const t = useTranslations("gifts.header");
  return (
    <section className="bg-sand-100">
      <div className="mx-auto flex max-w-3xl flex-col items-center px-5 pt-32 pb-16 text-center md:pt-48 md:pb-20">
        <h1 className="font-display text-petroleum-700 text-4xl tracking-tight text-balance md:text-6xl">
          {t("title")}
        </h1>
        <p className="text-petroleum-700 mt-6 text-xl">
          {/* `font-medium` is the heaviest weight the site loads. */}
          <strong className="font-medium">{t("tagline")}</strong>
        </p>
        <p className="text-petroleum-500 mt-4 max-w-xl leading-relaxed text-balance">
          {t("body")}
        </p>
        {hasTreatments && (
          <Button
            variant="solid"
            size="md"
            href="#gift-catalog"
            className="mt-8"
          >
            {t("cta")}
          </Button>
        )}
      </div>
    </section>
  );
}
