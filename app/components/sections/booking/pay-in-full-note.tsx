import { useTranslations } from "next-intl";

/**
 * Why the whole price is paid when the booking is made, told warmly: the time
 * and the space are reserved for her alone. Shown in the payment step and in
 * the confirmation (`ConfirmStep`, `ConfirmationContent`), where the booking
 * is paid in full and nothing is left to pay later. Says nothing about a
 * price, a percentage or a discount: those are the payment step's own lines,
 * read from the centre's settings.
 *
 * The words are PROVISIONAL, as written in the meeting, until Yuli confirms
 * them (`messages/{es,en}/booking.json`, `payInFull`). Reads translations
 * only, so it works on the server and in the browser.
 */
export function PayInFullNote({
  align = "left",
}: {
  align?: "left" | "center";
}) {
  const t = useTranslations("booking.payInFull");
  return (
    <div
      data-pay-in-full-note
      className={`bg-sand-100 flex flex-col gap-1 rounded-xl px-5 py-4 ${
        align === "center" ? "text-center" : "text-left"
      }`}
    >
      <p className="font-display text-petroleum-700 text-lg">{t("heading")}</p>
      <p className="text-petroleum-500 text-sm leading-relaxed">{t("body")}</p>
    </div>
  );
}
