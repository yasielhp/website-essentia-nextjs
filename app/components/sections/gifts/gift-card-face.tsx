import Image from "next/image";
import { useTranslations } from "next-intl";
import type { GiftCatalogItem } from "./catalog-model";

/**
 * The gift card, as the buyer sees it before paying: 16:9, with the
 * treatment's own picture behind and a deep petroleum gradient over it that
 * fades towards the right, so the words (all on the left) always sit on the
 * dark (the owner's, 2026-12-25). A treatment with no picture is plain petroleum.
 *
 * 16:9 is the shape it takes, not a limit: a long dedication, or a phone, makes
 * it taller and nothing is cut. That is why the rounding clips the picture's
 * own box and not the card: a card that hides its overflow would not grow.
 *
 * It carries NO PRICE, as the card that is emailed does not: what was paid is
 * the buyer's business. The code is the example shape (`ESS-XXXXXXXX`), since
 * the real one is drawn when the payment is confirmed and nothing here knows
 * it. What the buyer typed is drawn as TEXT: React escapes it, and the schema
 * has already refused markup.
 *
 * The phrase and the short description exist only for the treatments the
 * copy has words for (`GiftCatalogItem.copyKey`): another one is drawn
 * without them rather than with something made up.
 */
export function GiftCardFace({
  item,
  senderName,
  recipientName,
  message,
}: {
  item: GiftCatalogItem;
  senderName: string;
  recipientName: string;
  message: string;
}) {
  const t = useTranslations("gifts.card");
  const copy = item.copyKey ? `copy.${item.copyKey}` : null;
  const phrase = copy && t.has(`${copy}.phrase`) ? t(`${copy}.phrase`) : null;
  const description =
    copy && t.has(`${copy}.description`)
      ? t(`${copy}.description`, { minutes: item.minutes })
      : null;

  const to = recipientName.trim();
  const from = senderName.trim();
  const dedication = message.trim();

  return (
    <div className="bg-petroleum-800 text-sand-50 relative isolate flex aspect-video w-full flex-col justify-between gap-8 rounded-2xl p-6 shadow-sm sm:p-10">
      {item.image && (
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10 overflow-hidden rounded-2xl"
        >
          <Image
            src={item.image}
            alt=""
            fill
            sizes="(min-width: 960px) 896px, 100vw"
            className="object-cover"
          />
          {/* A phone's words cross the whole card: there it is dark throughout. */}
          <div className="bg-petroleum-800/80 sm:from-petroleum-800 sm:via-petroleum-800/85 sm:to-petroleum-800/10 absolute inset-0 sm:bg-transparent sm:bg-linear-to-r sm:from-25% sm:via-55%" />
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <p className="font-display text-3xl tracking-wide">{t("brand")}</p>
        <p className="text-sand-200 text-xs tracking-[0.3em] uppercase">
          {t("label")}
        </p>
      </div>

      <div className="flex flex-col gap-3 sm:max-w-[60%]">
        <h3 className="font-display text-4xl text-balance">{item.name}</h3>
        {phrase && <p className="text-sand-100 text-balance">{phrase}</p>}
        <div className="flex flex-col gap-1 text-sm">
          <p className={to ? "" : "text-sand-200"}>
            {to ? t("to", { name: to }) : t("toEmpty")}
          </p>
          <p className={from ? "" : "text-sand-200"}>
            {from ? t("from", { name: from }) : t("fromEmpty")}
          </p>
        </div>
        <p
          className={`text-sm leading-relaxed wrap-anywhere whitespace-pre-line ${
            dedication ? "" : "text-sand-200"
          }`}
        >
          {dedication || t("messageEmpty")}
        </p>
        {description && <p className="text-sand-100 text-sm">{description}</p>}
      </div>

      <div className="text-sand-200 flex flex-col gap-1 text-xs sm:max-w-[60%]">
        <p className="tracking-[0.2em]">{t("code")}</p>
        <p>{t("site")}</p>
      </div>
    </div>
  );
}
