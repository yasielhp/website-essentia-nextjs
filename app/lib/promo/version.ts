import type { PromoLocale, PromoModal } from "./schema";

/**
 * The VERSION of what a visitor is shown: a short hash of the words and the
 * coupon on the window, in her language. It is what her browser stores when she
 * closes or uses the window (`essentia_promo:v1`), and it decides whether she
 * is shown it again.
 *
 * WHAT IS IN IT, and only that: WHICH window it is (its row's id in
 * `promo_windows`), the four texts of the language asked for (eyebrow, title,
 * body, button), the ADDRESS the button leads to (a window that sends people
 * somewhere else is another window), the coupon's code and the discount that
 * goes with it (type and value). Change any of those and the window is a NEW
 * one, and everybody who closed the old one sees it again. A `capture` window
 * adds its kind and its two extra lines, and leaves its code OUT: that code
 * is sent only by e-mail, and this hash travels in the public reply and is
 * not one-way (below), so it must not be a way to confirm a guessed code. Its
 * discount stays in (the reply says it anyway).
 *
 * NOT in it: the window's name (the team's, never shown), whether it is
 * switched on, how long it waits, its dates, the other language, the coupon's
 * name or its limits.
 * Those change all the time (a toggle at night, a longer delay, a new end
 * date) without the window saying anything new, and the row's `updated_at`,
 * which moves on every save, would have shown the window again to the whole
 * audience each time. A coupon whose discount was edited IS another offer, so
 * the discount is in.
 *
 * THE ID IS IN because there are several windows now, one after another: a
 * new window is a new offer even when it copies the words of the last one
 * (December's "10 % en tu primera sesión" again in January), and a visitor who
 * closed December's must be shown January's. The id never changes for the
 * life of a row, so editing a window keeps it the same window unless what it
 * says changed.
 *
 * PURE and dependency free, so it runs wherever it is imported and gives the
 * same text everywhere: the route sends it and the browser only keeps it. Not
 * a security hash and not meant to be: a collision would only hide a window
 * from somebody who closed a different one, at odds of one in 2^64. And it
 * HIDES NOTHING: whatever goes into it can be checked against it (even
 * without the window's id, from the replies in both languages), so nothing
 * that must stay secret may go in (hence a capture window's code stays out).
 * The algorithm and the list of what is hashed are pinned by a test, because
 * changing either shows the window again to everybody once. Adding the address
 * did, on purpose (nothing was deployed with the earlier one); adding the id
 * did too: the window copied from `app_settings` into the table is, to a
 * visitor's browser, a new window, shown once more to whoever had closed it.
 * Taking a capture window's code out changed only capture windows' versions,
 * before any capture window existed.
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

/**
 * The version of window `windowId` (its row's id) in `locale`. The id comes
 * first because it says WHICH window, and the rest what it says.
 */
export function promoVersionOf(
  windowId: string,
  setting: Pick<PromoModal, "content" | "couponCode">,
  locale: PromoLocale,
  discount: VersionDiscount | null,
): string {
  const { eyebrow, title, body, button } = setting.content[locale];
  // A snapshot kept by an older build has no kind: a `button` window.
  const capture = setting.content.kind === "capture";
  // A snapshot kept by an older build has no address: the same as none, so it
  // hashes as the window it will be once it is read again.
  const url = setting.content[locale].url ?? "";
  // JSON, not a joined string: a quote or a separator inside a text cannot be
  // taken for the edge of another field, so two different windows never
  // spell the same input. A coupon-less window has `null` where the others
  // have their code and discount. A CAPTURE window has `null` where the code
  // would be: its code goes by e-mail only, and this hash is public and can
  // be undone (cyrb53 is not a one-way function), so a code in its input
  // could be confirmed from the replies in both languages.
  const canonical = JSON.stringify([
    windowId,
    eyebrow,
    title,
    body,
    button,
    url,
    discount === null || capture ? null : setting.couponCode,
    discount === null ? null : discount.type,
    discount === null ? null : discount.value,
    // A `button` window hashes EXACTLY as it always did, so the visitors who
    // closed or used one do not see it again for a deploy; only a capture
    // window, which did not exist, adds its kind and its two lines.
    ...(capture
      ? [
          "capture",
          setting.content[locale].topLine ?? "",
          setting.content[locale].fineprint ?? "",
        ]
      : []),
  ]);
  return hash64(canonical);
}
