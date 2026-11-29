/**
 * Where the welcome window's button may lead, and the ONE definition of an
 * address it may carry. PURE, with no imports at all: the setting's schema, the
 * admin form, the public route, the browser's reader of the reply and the
 * dialog all ask this same function, so an address the administrator may save
 * is exactly an address the site will draw, and one that is not is refused at
 * every step instead of being "fixed" at one of them.
 *
 * AN ADDRESS IS ONE OF THREE THINGS:
 *
 *  - NONE: the empty string. The button then leads to the booking page (and
 *    keeps the window's coupon, if it names one, for the payment step).
 *  - AN ADDRESS ON THIS SITE: it starts with ONE `/` (never `//`, which is
 *    another site's address written without its scheme), and may carry a
 *    query and a `#` fragment: `/es/reserva`, `/wellness?x=1#top`.
 *  - A FULL ADDRESS ON ANOTHER SITE: it starts with `https://`, has a host, and
 *    has NO credentials (`https://user:pass@host`, and the lookalike
 *    `https://this-site.com@evil.com`, whose "user" is the real host).
 *
 * A full address whose host IS this site's (`NEXT_PUBLIC_APP_URL`'s host, with
 * or without `www.`) is an address ON THIS SITE written in full, the way it
 * is copied from the browser's bar: it counts as internal and its target is
 * its path, query and fragment, in the same tab (`promoInternalPath`), so it
 * is never sent to a new tab for being spelled out. With the site's address
 * unset, or unreadable, no host is the site's and every `https://` address is
 * another site's.
 *
 * Anything else is refused: `http://` (the site is served over https and a
 * plain link is a downgrade), `javascript:`, `data:`, `mailto:` and every other
 * scheme, `//host`, `/\host` (browsers read a backslash as a slash), a bare
 * `example.com`, a query or a fragment on its own. Nothing is cleaned up: a
 * refusal is a field error the administrator reads, never an address changed
 * on her behalf.
 *
 * IN NO ADDRESS: whitespace of any kind, control characters, the invisible
 * format characters (zero-width spaces, bidirectional marks), a backslash, a
 * quote (single or double) or an angle bracket. They have no place in a link
 * and are what an attribute or a markup injection is made of. Percent-encoded
 * bytes are data and are fine (`%0d%0a` is the three characters `%0d%0a`); an
 * ACTUAL tab or line break is not.
 *
 * A length cap, in code points as every text of the window is counted, bounds
 * what a damaged response may put in a link.
 */

/** The longest address, in code points: the same cap the setting's schema holds. */
export const PROMO_URL_MAX = 500;

/** What cannot be in any address (see above); `u` for the properties. */
const NOT_IN_AN_ADDRESS = /[\s\p{Cc}\p{Cf}\p{Zl}\p{Zp}\\"'<>]/u;

/** `https://` and a host: something that is not a `/`, `?` or `#` straight after. */
const HTTPS_WITH_HOST = /^https:\/\/[^/?#]/i;

/** A scheme used as a throwaway origin to read a path against. */
const PROBE = "https://probe.invalid";

export type PromoUrlKind = "internal" | "external";

/**
 * This site's host, from its public address, or null when that is not set or
 * not an address. Read where it is asked (not once at load) so a test can set
 * it; `process.env.NEXT_PUBLIC_APP_URL` is written out in full because that is
 * the form the build replaces in the browser.
 */
function siteHost(): string | null {
  const raw = process.env.NEXT_PUBLIC_APP_URL;
  if (!raw) return null;
  try {
    const host = new URL(raw).host.toLowerCase();
    return host === "" ? null : host;
  } catch {
    return null;
  }
}

/** A host with its `www.` taken off, so the bare name and its twin are one. */
const bare = (host: string) => host.toLowerCase().replace(/^www\./, "");

/** Whether a host is this site's, `www.` or not. */
function isOwnHost(host: string): boolean {
  const own = siteHost();
  return own !== null && bare(host) === bare(own);
}

/**
 * What kind of address a text is, or null when it is none of the two (the empty
 * one included: "none" is not a kind of address, it is the absence of one).
 * Never throws.
 */
export function promoUrlKind(value: unknown): PromoUrlKind | null {
  if (typeof value !== "string" || value === "") return null;
  // A lone half of a surrogate pair is not text.
  if (!value.isWellFormed()) return null;
  if (Array.from(value).length > PROMO_URL_MAX) return null;
  if (NOT_IN_AN_ADDRESS.test(value)) return null;

  if (value.startsWith("/")) {
    // One slash: `//host` is another site.
    if (value.startsWith("//")) return null;
    try {
      // However it is spelled, it must still be this site once read.
      const read = new URL(value, PROBE);
      return read.origin === PROBE ? "internal" : null;
    } catch {
      return null;
    }
  }

  if (HTTPS_WITH_HOST.test(value)) {
    try {
      const read = new URL(value);
      if (read.protocol !== "https:") return null;
      if (read.hostname === "") return null;
      if (read.username !== "" || read.password !== "") return null;
      return isOwnHost(read.host) ? "internal" : "external";
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Where a button with this address goes WITHIN this site: the address itself
 * when it is already a path, and the path, query and fragment of a full
 * address of this site. For an address that is not internal (or is no
 * address), `null`. This is the one place that turns a full own-site address
 * into a target, so the dialog, the route and the preview agree.
 */
export function promoInternalPath(value: unknown): string | null {
  if (promoUrlKind(value) !== "internal") return null;
  const text = value as string;
  if (text.startsWith("/")) return text;
  const read = new URL(text);
  return `${read.pathname}${read.search}${read.hash}`;
}

/**
 * Whether a value may be the address of the window's button: none (the empty
 * string), an address on this site, or a full `https://` one. Anything that is
 * not a string is not.
 */
export function isPromoUrl(value: unknown): value is string {
  return value === "" || promoUrlKind(value) !== null;
}
