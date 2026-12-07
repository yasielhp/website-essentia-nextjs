import { useLocale, useTranslations } from "next-intl";
import { Button } from "@components/ui/button";
import { giftsShown } from "@/lib/gifts/switch";
import { giftsHref } from "./gift-links";

/**
 * «Regala tiempo. Regala cuidado.» on the home page (the source document's
 * pages 5 and 6): a band of the deep petroleum between the page's own
 * sections, with the words of the gifts page's head and the button that goes
 * to it.
 *
 * Self-contained: `GiftHomeSection` is what the home page mounts, and it draws
 * nothing while the gifts are not shown (`giftsShown()`, asked HERE, on the
 * server, because it reads an environment variable the browser does not have).
 * It is not a client component and must not become one for that reason.
 */
export function GiftHomeSectionView() {
  const t = useTranslations("gifts.home");
  const locale = useLocale() === "es" ? "es" : "en";
  return (
    <section className="bg-petroleum-700">
      <div className="mx-auto flex max-w-3xl flex-col items-center px-5 py-20 text-center md:py-28">
        <p className="text-sand-500 text-xs tracking-[0.3em] uppercase">
          {t("eyebrow")}
        </p>
        <h2 className="font-display text-sand-50 mt-5 text-4xl text-balance md:text-5xl">
          <strong className="font-normal">{t("title")}</strong>
        </h2>
        <p className="text-sand-500 mt-5 max-w-xl leading-relaxed text-balance">
          {t("body")}
        </p>
        <Button
          variant="white"
          size="md"
          href={giftsHref(locale)}
          className="mt-8"
        >
          {t("cta")}
        </Button>
      </div>
    </section>
  );
}

export async function GiftHomeSection() {
  if (!giftsShown()) return null;
  return <GiftHomeSectionView />;
}
