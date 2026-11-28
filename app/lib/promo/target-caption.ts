import { isPromoUrl } from "./url";

/**
 * What the picture of the window says about where its button LEADS, decided
 * apart from the markup: the address typed in the language on screen, and the
 * coupon the window names. Pure, so the words and the rules are held by tests;
 * the preview draws what this says as text nodes and nothing else.
 *
 *  - no address: the button leads to the booking page of the language (the
 *    default);
 *  - an address that passes `isPromoUrl`: it leads there, said as typed;
 *  - an address that does not: the picture says so and does not repeat it as a
 *    destination (it cannot be saved, and it is never a link).
 *
 * `keepsCode` is the coupon the button keeps for the payment step: it does so
 * WHATEVER the address (the window saves the code and then goes where it is
 * told), so it is told apart from where the button leads.
 */

export type TargetCaption =
  | { kind: "booking"; keepsCode: string | null }
  | { kind: "address"; address: string; keepsCode: string | null }
  | { kind: "invalid"; keepsCode: string | null };

export function targetCaption(
  typedUrl: string,
  couponCode: string | null,
): TargetCaption {
  const address = typedUrl.trim();
  const keepsCode =
    couponCode === null || couponCode === "" ? null : couponCode;
  if (address === "") return { kind: "booking", keepsCode };
  if (!isPromoUrl(address)) return { kind: "invalid", keepsCode };
  return { kind: "address", address, keepsCode };
}
