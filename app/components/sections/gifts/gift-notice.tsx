import { useTranslations } from "next-intl";
import type { GiftNotice as GiftNoticeKind } from "./gift-links";

/**
 * What the visitor is told on the way back from the bank (`?gift=`).
 *
 * The thank-you does not promise a delivery: the page is reached from the
 * bank's return address, which proves nothing about the payment (the bank's
 * own notification is what records it), so it says the receipt follows the
 * bank's confirmation. The cancelled notice only says it was not completed.
 */
export function GiftNotice({ kind }: { kind: GiftNoticeKind }) {
  const t = useTranslations("gifts.notices");
  return (
    <section className="bg-sand-50">
      <div className="mx-auto max-w-3xl px-5 pt-10">
        <div
          role="status"
          className={`rounded-2xl border px-6 py-5 text-center ${
            kind === "thanks"
              ? "border-petroleum-100 bg-petroleum-50"
              : "border-sand-300 bg-sand-100"
          }`}
        >
          <p className="font-display text-petroleum-700 text-xl">
            {t(`${kind}.title`)}
          </p>
          <p className="text-petroleum-500 mt-1 text-sm">{t(`${kind}.body`)}</p>
        </div>
      </div>
    </section>
  );
}
