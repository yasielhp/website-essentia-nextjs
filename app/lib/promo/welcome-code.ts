import {
  welcomeCodeEmail,
  welcomeCodeSubject,
} from "@/emails/templates/welcome-code";
import { sendEmail } from "@/emails/send";
import { euroAmount } from "@/components/promo-modal/decide";
import { promoBookingHref } from "@/components/promo-modal/booking-href";
import { getAppUrl } from "@/lib/env";
import { unsubscribeHeaders } from "@/lib/one-click-unsubscribe";
import type { PromoDiscount } from "./response";
import type { PromoLocale } from "./schema";

/**
 * The e-mail that carries a capture window's coupon code to the address its
 * visitor gave. SERVER ONLY.
 *
 * What it is made of is the server's own: the code and the discount of the
 * coupon the window names (read from the kept snapshot, never from the
 * browser), links on the app's own origin, and the address's unsubscribe
 * token. Never a name: nobody gave one. It is a commercial message (the
 * address was just put on the newsletter), so it is NEVER blind-copied to the
 * office (each captured address would otherwise be copied to it), carries the
 * `List-Unsubscribe` headers a campaign carries, and always ends with the way
 * to leave the list.
 *
 * It does not throw and logs no address: a refusal of Resend is a fixed line,
 * because Resend's own words may quote the address.
 */

/** «10 %» or «7,00 €»: the discount as the e-mail says it (the word «descuento» is not used). */
export function discountText(
  discount: PromoDiscount,
  locale: PromoLocale,
): string {
  return discount.type === "percent"
    ? `${discount.value} %`
    : euroAmount(discount.value, locale);
}

/** Where the unsubscribe link of an address goes: the same page every campaign's does. */
export function unsubscribeUrlFor(
  token: string,
  locale: PromoLocale,
  appUrl: string = getAppUrl(),
): string {
  return `${appUrl}${locale === "es" ? "/es" : ""}/newsletter/unsubscribe?token=${encodeURIComponent(token)}`;
}

export type WelcomeCodeSend = {
  to: string;
  locale: PromoLocale;
  code: string;
  discount: PromoDiscount;
  unsubscribeToken: string;
};

/** What sending is, so the door can be tested with another. */
export type WelcomeCodeSender = (send: WelcomeCodeSend) => Promise<boolean>;

/** Sends the e-mail. True when Resend took it (or, with no key set, when it was skipped as it always is). */
export const sendWelcomeCode: WelcomeCodeSender = async ({
  to,
  locale,
  code,
  discount,
  unsubscribeToken,
}) => {
  try {
    const appUrl = getAppUrl();
    const unsubscribeUrl = unsubscribeUrlFor(unsubscribeToken, locale, appUrl);
    const html = welcomeCodeEmail({
      code,
      discount: discountText(discount, locale),
      bookUrl: `${appUrl}${promoBookingHref(locale, code)}`,
      unsubscribeUrl,
      locale,
    });
    const { error } = await sendEmail({
      to,
      subject: welcomeCodeSubject(locale),
      html,
      blindCopy: false,
      tags: { kind: "welcome_code" },
      // The header points at the ONE-CLICK address, which a mail provider
      // POSTs to (RFC 8058); the body's link stays the page.
      headers: unsubscribeHeaders(
        appUrl,
        unsubscribeToken,
        locale,
        unsubscribeUrl,
      ),
    });
    if (error) {
      console.error("[welcome-code] the e-mail was refused");
      return false;
    }
    return true;
  } catch {
    console.error("[welcome-code] the e-mail could not be sent");
    return false;
  }
};
