import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import { getLocale } from "next-intl/server";
import { Button } from "@components/ui/button";
import { homeGiftChoice, homeGiftTreatments } from "@/lib/gifts/home-catalog";
import { giftsShown } from "@/lib/gifts/switch";
import { toCatalogItems } from "./catalog-items";
import { featuredHomeGifts, type GiftCatalogItem } from "./catalog-model";
import { giftsHref } from "./gift-links";

/**
 * «Regala Essentia» on the home page (the source document's pages 5 and 6; out
 * of the menu since 2026-12-18, owner's decision): a band of the deep petroleum
 * between the page's own sections, with the words of the gifts page's head, a
 * few treatments that can be given, with their pictures (the ones chosen in
 * the dashboard, and one of each group where none is: `featuredHomeGifts`)
 * and the button that goes to the page.
 *
 * Each card is a link to the gifts page with its treatment already chosen
 * (`?tier=`); the page reads the catalogue live and the checkout charges only
 * what it reads itself, so a card here decides nothing. With no cards (none on
 * offer, or the read failed) the band keeps its words and its button.
 *
 * Self-contained: `GiftHomeSection` is what the home page mounts, and it draws
 * nothing while the gifts are not shown (`giftsShown()`, asked HERE, on the
 * server, because it reads an environment variable the browser does not have).
 * It is not a client component and must not become one for that reason.
 */

function GiftHomeCard({
  item,
  locale,
}: {
  item: GiftCatalogItem;
  locale: "es" | "en";
}) {
  const t = useTranslations("gifts.home");
  const tCatalog = useTranslations("gifts.catalog");
  const tCard = useTranslations("gifts.card");
  const copy = item.copyKey ? `copy.${item.copyKey}` : null;
  const phrase =
    copy && tCard.has(`${copy}.phrase`) ? tCard(`${copy}.phrase`) : null;

  return (
    <article className="bg-petroleum-800 relative flex h-full flex-col overflow-hidden rounded-2xl text-left ring-1 ring-white/10">
      <div className="bg-petroleum-600 relative aspect-4/3">
        {item.image && (
          <Image
            src={item.image}
            alt=""
            fill
            sizes="(min-width: 1024px) 352px, (min-width: 640px) 50vw, 100vw"
            className="object-cover"
          />
        )}
      </div>
      <div className="flex flex-1 flex-col gap-3 p-6">
        <p className="text-sand-500 text-xs tracking-[0.3em] uppercase">
          {tCatalog(`groups.${item.group}`)}
        </p>
        <h3 className="font-display text-sand-50 text-2xl text-balance">
          {item.name}
        </h3>
        {phrase && (
          <p className="text-sand-100 text-sm text-balance">{phrase}</p>
        )}
        <p className="text-sand-500 mt-auto pt-1 text-sm tracking-wide">
          {tCatalog("meta", { minutes: item.minutes, price: item.priceText })}
        </p>
        {/* The link covers the whole card (`after:inset-0`), so the picture
            opens it too; its name says which treatment, so a list of links
            read aloud tells them apart. */}
        <Button
          variant="outline-white"
          size="md"
          href={giftsHref(locale, item.tierId)}
          aria-label={`${t("give")}: ${item.name}`}
          className="mt-2 w-full after:absolute after:inset-0 after:rounded-2xl"
        >
          {t("give")}
        </Button>
      </div>
    </article>
  );
}

export function GiftHomeSectionView({
  items = [],
}: {
  items?: readonly GiftCatalogItem[];
}) {
  const t = useTranslations("gifts.home");
  const locale = useLocale() === "es" ? "es" : "en";
  return (
    <section className="bg-petroleum-700">
      <div className="mx-auto flex max-w-6xl flex-col items-center px-5 py-20 text-center md:py-28">
        <p className="text-sand-500 text-xs tracking-[0.3em] uppercase">
          {t("eyebrow")}
        </p>
        <h2 className="font-display text-sand-50 mt-5 max-w-3xl text-4xl text-balance md:text-5xl">
          <strong className="font-normal">{t("title")}</strong>
        </h2>
        <p className="text-sand-500 mt-5 max-w-xl leading-relaxed text-balance">
          {t("body")}
        </p>
        {items.length > 0 && (
          <ul className="mt-12 grid w-full gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((item) => (
              <li key={item.tierId}>
                <GiftHomeCard item={item} locale={locale} />
              </li>
            ))}
          </ul>
        )}
        <Button
          variant="white"
          size="md"
          href={giftsHref(locale)}
          className={`${items.length > 0 ? "mt-12" : "mt-8"} w-full sm:w-auto`}
        >
          {items.length > 0 ? t("all") : t("cta")}
        </Button>
      </div>
    </section>
  );
}

export async function GiftHomeSection() {
  if (!giftsShown()) return null;
  const locale = (await getLocale()) === "es" ? "es" : "en";
  const [treatments, choice] = await Promise.all([
    homeGiftTreatments(locale),
    homeGiftChoice(),
  ]);
  const items = featuredHomeGifts(toCatalogItems(treatments, locale), choice);
  return <GiftHomeSectionView items={items} />;
}
