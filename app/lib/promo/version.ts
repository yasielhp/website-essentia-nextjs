import type { PromoLocale, PromoModal } from "./schema";

/**
 * The VERSION of what a visitor is shown: a short hash of the words and the
 * coupon on the window, in her language. It is what her browser stores when she
 * closes or uses the window (`essentia_promo:v1`), and it decides whether she
 * is shown it again.
 *
 * WHAT IS IN IT, and only that: the four texts of the language asked for
 * (eyebrow, title, body, button), the ADDRESS the button leads to (a window
 * that sends people somewhere else is another window), the coupon's code and
 * the discount that goes with it (type and value). Change any of those and the
 * window is a NEW one, and everybody who closed the old one sees it again. NOT in it: whether it is
 * switched on, how long it waits, its dates, the other language, the
 * coupon's name or its limits. Those change all the time (a toggle at night, a
 * longer delay, a new end date) without the window saying anything new, and
 * the row's `updated_at`, which moves on every save, would have shown the
 * window again to the whole audience each time. A coupon whose discount was
 * edited IS another offer, so the discount is in.
 *
 * PURE and dependency free, so it runs wherever it is imported and gives the
 * same text everywhere: the route sends it and the browser only keeps it. Not
 * a security hash and not meant to be: a collision would only hide a window
 * from somebody who closed a different one, at odds of one in 2^64. The
 * algorithm and the list of what is hashed are pinned by a test, because
 * changing either shows the window again to everybody once (adding the address
 * did, on purpose: nothing was deployed with the earlier one).
 */

/** What the visitor is told about the coupon (the reply's own `discount`), or null. */
export type VersionDiscount = { type: "percent" | "fixed"; value: number };

/**
 * 64 bits as 16 hex digits: cyrb53's two 32-bit lanes over the UTF-16 code
 * units, each finished with the avalanche step that spreads the last
 * characters over every bit.
 */
export function hash64(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ unit, 2654435761);
    h2 = Math.imul(h2 ^ unit, 1597334677);
  }
  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, "0");
  return hex(h1) + hex(h2);
}

export function promoVersionOf(
  setting: Pick<PromoModal, "content" | "couponCode">,
  locale: PromoLocale,
  discount: VersionDiscount | null,
): string {
  const { eyebrow, title, body, button } = setting.content[locale];
  // A snapshot kept by an older build has no address: the same as none, so it
  // hashes as the window it will be once it is read again.
  const url = setting.content[locale].url ?? "";
  // JSON, not a joined string: a quote or a separator inside a text cannot be
  // taken for the edge of another field, so two different windows never
  // spell the same input. A coupon-less window has `null` where the others
  // have their code and discount.
  const canonical = JSON.stringify([
    eyebrow,
    title,
    body,
    button,
    url,
    discount === null ? null : setting.couponCode,
    discount === null ? null : discount.type,
    discount === null ? null : discount.value,
  ]);
  return hash64(canonical);
}
