/**
 * A link that opens a WhatsApp conversation with a number, with the first
 * message already written (`https://wa.me/<digits>?text=<message>`).
 *
 * Pure and browser-safe: it sends nothing and reads nothing. The ONLY number
 * the site links to is `WHATSAPP_NUMBER` (`app/constants/contact.tsx`); this
 * module just builds the address, so the digits and the encoding are decided
 * (and tested) in one place. It lives beside the other flat helpers of
 * `app/lib`, not in `app/lib/whatsapp/`, which is the server's side (Meta's
 * client, the inbox, the agent) and has guards of its own.
 */

/** What `wa.me` takes: the international number as digits, no leading zero. */
const WA_DIGITS = /^[1-9][0-9]{7,14}$/;

/**
 * The number as `wa.me` wants it, or null when it cannot be one. A number
 * written the way people write them (`+34 711 51 00 31`, `0034 711…`) is
 * accepted and cleaned; anything else that is not 8 to 15 digits is not.
 */
export function whatsappDigits(raw: string): string | null {
  const cleaned = raw.replace(/[\s().-]/g, "").replace(/^\+/, "");
  const digits = cleaned.startsWith("00") ? cleaned.slice(2) : cleaned;
  return WA_DIGITS.test(digits) ? digits : null;
}

/** The message with what cannot be encoded left out (a lone half of a pair). */
function wellFormed(text: string): string {
  return Array.from(text)
    .filter((char) => {
      const code = char.codePointAt(0) ?? 0;
      return code < 0xd800 || code > 0xdfff;
    })
    .join("");
}

/**
 * `https://wa.me/<digits>`, plus `?text=<message>` when there is one. The
 * message is trimmed and percent-encoded whole (`¿`, `?`, `&`, `#`, accents
 * and line breaks all survive the trip); one that is empty after trimming
 * makes a link with no text, never `?text=`. Returns null when the number is
 * not usable, so a caller draws nothing rather than a broken link.
 */
export function whatsappLink(digits: string, message = ""): string | null {
  const number = whatsappDigits(digits);
  if (!number) return null;
  const text = wellFormed(message).trim();
  return text
    ? `https://wa.me/${number}?text=${encodeURIComponent(text)}`
    : `https://wa.me/${number}`;
}
