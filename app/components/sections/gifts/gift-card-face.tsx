import { useTranslations } from "next-intl";
import type { GiftCatalogItem } from "./catalog-model";

/**
 * The card the recipient gets, as the buyer sees it before paying (the design
 * of the source document's page 6: deep petroleum, centred).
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
    <div className="bg-petroleum-700 text-sand-50 mx-auto flex w-full max-w-md flex-col items-center gap-4 rounded-2xl px-8 py-10 text-center shadow-sm">
      <p className="font-display text-3xl tracking-wide">{t("brand")}</p>
      <p className="text-sand-500 text-xs tracking-[0.3em] uppercase">
        {t("label")}
      </p>
      <h3 className="font-display mt-2 text-3xl text-balance">{item.name}</h3>
      {phrase && <p className="text-sand-100 text-balance">{phrase}</p>}
      <div className="text-sand-100 mt-4 flex flex-col gap-1 text-sm">
        <p className={to ? "" : "text-sand-500"}>
          {to ? t("to", { name: to }) : t("toEmpty")}
        </p>
        <p className={from ? "" : "text-sand-500"}>
          {from ? t("from", { name: from }) : t("fromEmpty")}
        </p>
      </div>
      <p
        className={`max-w-xs text-sm leading-relaxed whitespace-pre-line ${
          dedication ? "text-sand-50" : "text-sand-500"
        }`}
      >
        {dedication || t("messageEmpty")}
      </p>
      {description && (
        <p className="text-sand-100 mt-2 text-sm text-balance">{description}</p>
      )}
      <p className="text-sand-500 mt-4 text-xs tracking-[0.2em]">{t("code")}</p>
      <p className="text-sand-600 text-xs">{t("site")}</p>
    </div>
  );
}
