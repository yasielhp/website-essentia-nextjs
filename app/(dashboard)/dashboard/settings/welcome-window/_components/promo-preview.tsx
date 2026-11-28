"use client";

import { useTranslations } from "next-intl";
import type { PromoText } from "@/lib/promo/schema";
import { targetCaption } from "@/lib/promo/target-caption";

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
 * Under the button a small caption says where it LEADS (the address typed for
 * this language, or the booking page by default) and, when the window names a
 * coupon, that the button keeps it for the payment step: text nodes only,
 * decided by `targetCaption`.
 *
 * The real component lives on the public site and is built by its own task:
 * this is the dashboard's reading of it, and it is kept simple on purpose.
 */
export function PromoPreview({
  text,
  code,
}: {
  text: PromoText;
  /** The coupon's code, or null for a window with no coupon. */
  code: string | null;
}) {
  const t = useTranslations("dashboard.settings.welcomeWindow.preview");
  const eyebrow = text.eyebrow.trim();
  const title = text.title.trim();
  const body = text.body.trim();
  const button = text.button.trim();
  const where = targetCaption(text.url, code);

  return (
    <div
      aria-hidden="true"
      className="bg-petroleum-700/70 relative flex min-h-[26rem] items-center justify-center overflow-hidden rounded-2xl p-5"
    >
      <div className="bg-sand-100 flex w-full max-w-xs flex-col items-center gap-3 rounded-3xl px-6 py-8 text-center break-words shadow-xl">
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
        {code !== null && (
          <p className="border-petroleum-300 text-petroleum-700 rounded-full border border-dashed px-4 py-1 font-mono text-sm tracking-wide">
            {code}
          </p>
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
        {/* Where the button leads, as text: the address as typed is a text node
            and never a link (the picture is not for pressing). */}
        <p className="text-petroleum-400 max-w-full text-xs break-words">
          {where.kind === "address"
            ? t("leadsTo", { address: where.address })
            : where.kind === "invalid"
              ? t("leadsToInvalid")
              : t("leadsToBooking")}
        </p>
        {where.keepsCode !== null && (
          <p className="text-petroleum-400 max-w-full text-xs break-words">
            {t("keepsCoupon", { code: where.keepsCode })}
          </p>
        )}
      </div>
    </div>
  );
}
