import { useTranslations } from "next-intl";
import { WaysCards } from "@/components/sections/booking/booking-ways";

/**
 * The head of the gifts page, laid out as the booking page's (the owner's,
 * 2026-12-25): the source document's headline (page 5) with its one line under
 * it, and the same two cards over the steps, the first saying what is done
 * here and the second offering advice on WhatsApp.
 */
export function GiftsHeader() {
  const t = useTranslations("gifts");
  return (
    <>
      <div className="mb-8 flex flex-col gap-2">
        <h1 className="font-display text-petroleum-700 text-4xl text-balance md:text-5xl">
          {t("header.title")}
        </h1>
        <p className="text-petroleum-400">{t("header.tagline")}</p>
      </div>
      <WaysCards
        title={t("ways.gift.title")}
        body={t("ways.gift.body")}
        adviceMessage={t("ways.adviceMessage")}
      />
    </>
  );
}
