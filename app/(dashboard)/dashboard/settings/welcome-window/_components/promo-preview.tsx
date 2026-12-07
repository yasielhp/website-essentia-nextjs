"use client";

import { createTranslator, useTranslations } from "next-intl";
import { discountLine } from "@/components/promo-modal/decide";
import type { DiscountLabel } from "@/lib/coupons/list-view";
import type { PromoKind, PromoText } from "@/lib/promo/schema";
import { targetCaption } from "@/lib/promo/target-caption";
import enCommon from "../../../../../../messages/en/common.json";
import esCommon from "../../../../../../messages/es/common.json";

/**
 * The site's own words for the chip (`common.promoModal`), of BOTH languages:
 * the picture is of the window in the language of the tab on screen, and the
 * dashboard's own language is the administrator's, not the visitor's.
 */
const COMMON = { es: esCommon, en: enCommon } as const;

/**
 * A drawing of the window as a visitor will see it: the small line above, the
 * title, the text, the coupon's code in a chip, and the button. It is a
 * PICTURE of the page and nothing more: no dialog role, no focus trap, nothing
 * that can be pressed or tabbed to (the button is a styled `span`), and it is
 * hidden from screen readers, who have the very same words in the fields.
 *
 * It draws what is typed as text nodes, never as markup, as the site does, and
 * in the language chosen over the texts. A field still empty shows what it
 * will need in a dimmed placeholder, so an unfinished window does not look
 * finished. It sits in a frame of its own with a dimmed backdrop (the way a
 * modal sits over a page). The frame has a least height and GROWS with the
 * text, and the card breaks a long word: at the caps (an 80-letter title, a
 * 400-letter paragraph, an unbroken run of letters) nothing is clipped and the
 * button is always there, instead of a fixed frame that cut the end off.
 *
 * The coupon's chip is the real window's: the code and, beside it, what the
 * coupon takes off, said with the very words the site's chip uses (the figure
 * alone: `common.promoModal.chipPercent` / `chipFixed`, through the same
 * `discountLine`) in the language of the text on screen, as a visitor reading
 * the site in it would see them, whatever language the dashboard is in.
 *
 * Under the FRAME (not inside the picture, which is hidden from screen
 * readers) two small lines say where the button LEADS (the address typed for
 * this language, or the booking page by default; another site's address says
 * it opens in a new tab) and, when the window names a coupon, that the button
 * keeps it for the payment step: text nodes only, decided by `targetCaption`.
 *
 * A window that ASKS FOR AN ADDRESS (`kind: "capture"`) is drawn in the order
 * of its composition (first line, caps line, headline, text, the field, her
 * consent line, the button, the small print) and shows NO code: the code
 * is not in the window, it is e-mailed. Under the frame a line says so, or says
 * the coupon is still to be chosen, since without it the window does not show.
 *
 * The real component lives on the public site and is built by its own task:
 * this is the dashboard's reading of it, and it is kept simple on purpose.
 */
export function PromoPreview({
  text,
  kind = "button",
  code,
  discount = null,
  language,
}: {
  text: PromoText;
  /** Whether the window has a button that leads somewhere, or asks for an address. */
  kind?: PromoKind;
  /** The coupon's code, or null for a window with no coupon. */
  code: string | null;
  /** What that coupon takes off, when the list knows it: shown in the chip as on the site. */
  discount?: DiscountLabel | null;
  /** The language of the text being shown: the chip's words and euros follow it. */
  language: "es" | "en";
}) {
  const t = useTranslations("dashboard.settings.welcomeWindow.preview");
  const tPromo = createTranslator({
    locale: language,
    messages: COMMON[language],
    namespace: "promoModal",
  });
  const tNews = createTranslator({
    locale: language,
    messages: COMMON[language],
    namespace: "newsletter",
  });
  const capture = kind === "capture";
  const topLine = (text.topLine ?? "").trim();
  const fineprint = (text.fineprint ?? "").trim();
  const eyebrow = text.eyebrow.trim();
  const title = text.title.trim();
  const body = text.body.trim();
  const button = text.button.trim();
  const where = targetCaption(text.url, code);
  const line =
    discount === null
      ? null
      : discountLine(
          discount.kind === "percent"
            ? { type: "percent", value: discount.value }
            : { type: "fixed", value: discount.cents },
          language,
        );
  const discountText =
    line === null
      ? null
      : line.key === "discountPercent"
        ? tPromo("chipPercent", line.values)
        : tPromo("chipFixed", line.values);

  return (
    <div className="flex flex-col gap-3">
      <div
        aria-hidden="true"
        className="bg-petroleum-700/70 relative flex min-h-[26rem] items-center justify-center overflow-hidden rounded-2xl p-5"
      >
        <div className="bg-sand-100 flex w-full max-w-xs flex-col items-center gap-3 rounded-3xl px-6 py-8 text-center break-words shadow-xl">
          {capture && topLine !== "" && (
            <p className="text-petroleum-500 text-xs">{topLine}</p>
          )}
          {eyebrow !== "" && (
            <p className="text-petroleum-500 text-[0.65rem] font-medium tracking-[0.18em] uppercase">
              {eyebrow}
            </p>
          )}
          <p
            className={`font-display text-2xl leading-tight ${
              title === "" ? "text-petroleum-300 italic" : "text-petroleum-700"
            }`}
          >
            {title === "" ? t("emptyTitle") : title}
          </p>
          {body !== "" && (
            <p className="text-petroleum-500 text-sm leading-relaxed">{body}</p>
          )}
          {!capture && code !== null && (
            <p className="border-petroleum-300 text-petroleum-700 inline-flex max-w-full flex-wrap items-center justify-center gap-x-2 rounded-full border border-dashed px-4 py-1 text-sm">
              <span className="font-mono tracking-wide break-all">{code}</span>
              {discountText !== null && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{discountText}</span>
                </>
              )}
            </p>
          )}
          {capture && (
            <>
              <span className="border-petroleum-200 text-petroleum-400 flex h-10 w-full items-center rounded-full border bg-white px-4 text-left text-xs">
                {tPromo("capture.emailPlaceholder")}
              </span>
              <span className="text-petroleum-500 flex w-full items-start gap-2 text-left text-[0.65rem] leading-snug">
                <span className="border-petroleum-300 mt-px size-3.5 shrink-0 rounded-sm border bg-white" />
                <span>
                  {tNews("consentLabel")} {tNews("privacyPolicy")}{" "}
                  {tPromo("capture.consentSuffix")}
                </span>
              </span>
            </>
          )}
          <span
            className={`mt-1 inline-flex rounded-full px-6 py-2.5 text-sm font-medium ${
              button === ""
                ? "border-petroleum-300 text-petroleum-300 border border-dashed italic"
                : "bg-petroleum-700 text-sand-100"
            }`}
          >
            {button === "" ? t("emptyButton") : button}
          </span>
          {capture && fineprint !== "" && (
            <p className="text-petroleum-500 text-[0.65rem] leading-snug">
              {fineprint}
            </p>
          )}
        </div>
      </div>
      {/* Under the frame, as plain text a screen reader reads: where the button
          leads (the address as typed is a text node and never a link) and the
          coupon it keeps. */}
      <div className="flex flex-col gap-1">
        {capture ? (
          <p className="text-petroleum-400 max-w-full text-xs break-words">
            {code === null ? t("captureNoCoupon") : t("captureSends", { code })}
          </p>
        ) : (
          <>
            <p className="text-petroleum-400 max-w-full text-xs break-words">
              {where.kind === "address"
                ? t(where.newTab ? "leadsToNewTab" : "leadsTo", {
                    address: where.address,
                  })
                : where.kind === "invalid"
                  ? t("leadsToInvalid")
                  : t("leadsToBooking")}
            </p>
            {where.keepsCode !== null && (
              <p className="text-petroleum-400 max-w-full text-xs break-words">
                {t("keepsCoupon", { code: where.keepsCode })}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
