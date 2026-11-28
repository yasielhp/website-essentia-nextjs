import { promoUrlKind } from "@/lib/promo/url";
import { promoBookingHref } from "./booking-href";

/**
 * Where the window's button goes, decided once and apart from the markup.
 *
 *  - NO ADDRESS (`href` null, which is what the route sends when the setting
 *    has none): today's behaviour, the booking page of the visitor's language
 *    with the window's coupon as `?cupon=` when it names one
 *    (`promoBookingHref`).
 *  - AN ADDRESS ON THIS SITE (`/es/reserva`, one slash, with its query and
 *    fragment): exactly that path, in the same tab. It is NOT passed through
 *    the router's locale-aware helpers: those would prefix the language a
 *    second time to a path the administrator already wrote in full.
 *  - A FULL `https://` ADDRESS: that address, to be opened in a new tab (the
 *    link carries `rel="noopener noreferrer"`, `promo-dialog.tsx`).
 *  - ANYTHING ELSE: `null`, and the window is not drawn. The route and the
 *    browser's reader already refuse an address that fails `isPromoUrl`, so
 *    this is the third lock, for what reaches here by another road (a test, a
 *    caller that skipped the reader): a link is never made of an address
 *    nobody checked.
 *
 * The coupon is NOT part of this decision: the window saves its code for the
 * payment step whatever the target (`promo-modal.tsx`, `writeAppliedCode`).
 */

export type PromoTarget = { href: string; external: boolean };

export function promoTarget(input: {
  href: string | null;
  code: string | null;
  locale: "en" | "es";
}): PromoTarget | null {
  const { href, code, locale } = input;
  if (href === null || href === "") {
    return { href: promoBookingHref(locale, code), external: false };
  }
  const kind = promoUrlKind(href);
  if (kind === "internal") return { href, external: false };
  if (kind === "external") return { href, external: true };
  return null;
}

/**
 * Whether a target may be drawn as a link: its address is one the setting could
 * hold, and its `external` flag says what the address says it is. A dialog
 * asks this of what it is handed before it makes a link of it.
 */
export function isDrawableTarget(target: PromoTarget): boolean {
  const kind = promoUrlKind(target.href);
  return kind !== null && (kind === "external") === target.external;
}
