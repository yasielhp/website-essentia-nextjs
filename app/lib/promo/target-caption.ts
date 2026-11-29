import { promoInternalPath, promoUrlKind } from "./url";

/**
 * What the picture of the window says about where its button LEADS, decided
 * apart from the markup: the address typed in the language on screen, and the
 * coupon the window names. Pure, so the words and the rules are held by tests;
 * the preview draws what this says as text nodes and nothing else.
 *
 *  - no address: the button leads to the booking page of the language (the
 *    default);
 *  - an address that passes `isPromoUrl`: it leads there. An address on this
 *    site is said as the path it goes to (a full one of this site's own host
 *    is said as its path, as the dialog will use it); another site's is said
 *    as typed and marked as opening in a new tab;
 *  - an address that does not: the picture says so and does not repeat it as a
 *    destination (it cannot be saved, and it is never a link).
 *
 * `keepsCode` is the coupon the button keeps for the payment step: it does so
 * WHATEVER the address (the window saves the code and then goes where it is
 * told), so it is told apart from where the button leads.
 */

export type TargetCaption =
  | { kind: "booking"; keepsCode: string | null }
  | {
      kind: "address";
      address: string;
      /** It opens in a new tab: the address is another site's. */
      newTab: boolean;
      keepsCode: string | null;
    }
  | { kind: "invalid"; keepsCode: string | null };

export function targetCaption(
  typedUrl: string,
  couponCode: string | null,
): TargetCaption {
  const address = typedUrl.trim();
  const keepsCode =
    couponCode === null || couponCode === "" ? null : couponCode;
  if (address === "") return { kind: "booking", keepsCode };
  const kind = promoUrlKind(address);
  if (kind === null) return { kind: "invalid", keepsCode };
  if (kind === "internal") {
    return {
      kind: "address",
      address: promoInternalPath(address) ?? address,
      newTab: false,
      keepsCode,
    };
  }
  return { kind: "address", address, newTab: true, keepsCode };
}
