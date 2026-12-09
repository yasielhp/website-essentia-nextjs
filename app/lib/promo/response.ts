import { normalizeCouponCode } from "@/lib/coupons/rules";
import { isPromoUrl } from "./url";

/**
 * What `GET /api/promo-modal` answers, and how the browser reads it. The ONE
 * module of the window's public side that both the route and the component
 * import, so it is PURE and browser-safe on purpose: nothing here reaches the
 * database, the admin client or a coupon table (`coupons-writes.test.ts` fails
 * if a module that runs in the browser does), and it imports no schema library.
 *
 * THE ANSWER IS ONE OF TWO SHAPES, and the keys are exactly these:
 *
 *   { show: false }
 *   { show: true, version, delayMs, kind, code, discount, href, text }
 *
 *  - `kind`: `button` (the window as it has always been) or `capture` (it asks
 *    for an e-mail address and sends the code to it). A `capture` reply has
 *    `code: null` ALWAYS: the code reaches a visitor only in the e-mail, never
 *    in this answer, which a CDN keeps and anybody can read. Its `discount` is
 *    still there (the floating button says «−10 % de bienvenida»), and its
 *    `href` is null (it has no button that leads anywhere).
 *  - `version`: 16 hex digits, a hash of what the visitor is shown (her
 *    language's texts, the address of the button, the code and the
 *    discount; a capture window's code is left out, since the hash can be
 *    undone; `version.ts`). A visitor who closed or used one version is shown
 *    the next, and changing only the switch, the delay or the dates leaves it
 *    as it was.
 *  - `delayMs`: how long after the page loaded the window may appear.
 *  - `code`, `discount`: the coupon the window announces, or both null when it
 *    announces none. `discount.value` is a percent (1..99) for `percent` and
 *    CENTS, a whole number, for `fixed` (money is integer cents everywhere but
 *    at the edges: the component turns it into euros to print it).
 *  - `href`: where the button leads, in the language the visitor asked for: an
 *    address on this site (`/es/reserva`, one slash), a full `https://` one, or
 *    null, which is the booking page of her language. Null is "the setting has
 *    none"; an address that is not one `isPromoUrl` accepts never leaves the
 *    route and is never read by the browser (see below).
 *  - `text`: the top line, eyebrow, title, body, button and small print in the
 *    language the visitor asked for, and no other language (the top line and
 *    the small print are empty for a `button` window).
 *
 * It says NOTHING else about the coupon (not its name, its id, who it is for,
 * how many uses it has or has left): the route builds the answer field by
 * field and never spreads a row into it, and a test pins the key set.
 *
 * THE BROWSER DOES NOT TRUST IT. A CDN may hold the answer of an older deploy,
 * and a hand-edited response is still text on a page, so `parsePromoReply`
 * reads anything it is given and answers `{ show: false }` for whatever is not
 * exactly one of the two shapes. It never throws.
 */

export type PromoDiscount = { type: "percent" | "fixed"; value: number };

/** The words of the window in one language. */
export type PromoReplyText = {
  /** A `capture` window's first line; empty for a `button` one. */
  topLine: string;
  eyebrow: string;
  title: string;
  body: string;
  button: string;
  /** A `capture` window's small print; empty for a `button` one. */
  fineprint: string;
};

export type PromoReplyKind = "button" | "capture";

export type PromoReply =
  | { show: false }
  | {
      show: true;
      version: string;
      delayMs: number;
      kind: PromoReplyKind;
      code: string | null;
      discount: PromoDiscount | null;
      /** Where the button leads (`url.ts`); null: the booking page. */
      href: string | null;
      text: PromoReplyText;
    };

/** The reply that shows nothing. A function: a caller can never change the next one. */
export const promoOff = (): PromoReply => ({ show: false });

/** The longest wait a stored window can ask for: its setting caps it at a minute. */
export const PROMO_MAX_DELAY_MS = 60_000;

/**
 * A sanity cap on every text, in code points, well above what the setting
 * allows (400 is the longest, the body): not a copy of the setting's own
 * limits, which this module cannot import without the schema library, but a
 * bound on what a damaged response may put on a page. A test keeps it at or above them.
 */
export const PROMO_TEXT_SANITY_CAP = 500;

/** The version is `hash64`'s: 16 lower-case hex digits. */
const VERSION = /^[0-9a-f]{16}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The keys of an object are exactly these, in any order. */
function hasExactly(value: Record<string, unknown>, keys: string[]): boolean {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => key in value);
}

/**
 * Whether a discount is one a visitor can be told about: a known type, and a
 * value the rules would accept (`couponDiscountCents` refuses the same ones):
 * a whole number above zero, and for a percent no more than 99. The one
 * definition of "meaningful", shared by the route (which will not announce
 * anything else) and by this reader.
 */
export function isMeaningfulDiscount(
  type: unknown,
  value: unknown,
): value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    return false;
  }
  if (type === "percent") return value <= 99;
  return type === "fixed";
}

/**
 * A text's length in CODE POINTS, as the setting's schema counts it: a body of
 * 400 emoji is 400 for the schema and 800 UTF-16 units, and a damaged-response
 * bound that counted units would refuse a window the administrator could save.
 */
const codePoints = (text: string): number => Array.from(text).length;

function parseText(value: unknown): PromoReplyText | null {
  if (!isRecord(value)) return null;
  if (
    !hasExactly(value, [
      "topLine",
      "eyebrow",
      "title",
      "body",
      "button",
      "fineprint",
    ])
  ) {
    return null;
  }
  const { topLine, eyebrow, title, body, button, fineprint } = value;
  for (const word of [topLine, eyebrow, title, body, button, fineprint]) {
    if (typeof word !== "string" || codePoints(word) > PROMO_TEXT_SANITY_CAP) {
      return null;
    }
  }
  // A window with no title or no button is not one the route would send.
  if ((title as string).trim() === "" || (button as string).trim() === "") {
    return null;
  }
  return {
    topLine: topLine as string,
    eyebrow: eyebrow as string,
    title: title as string,
    body: body as string,
    button: button as string,
    fineprint: fineprint as string,
  };
}

/**
 * The reply's `href`: null, or an address `isPromoUrl` accepts and that is not
 * empty (an empty one is `null`: there is one way to say "none"). Anything else
 * is not what the route sends: `undefined` is a reply of an older deploy
 * (missing key), and a value that fails the address rules is one nobody may
 * link to. `false` tells them apart from a null href.
 */
function parseHref(value: unknown): string | null | false {
  if (value === null) return null;
  if (typeof value !== "string" || value === "") return false;
  return isPromoUrl(value) ? value : false;
}

export function parsePromoReply(value: unknown): PromoReply {
  try {
    if (!isRecord(value)) return promoOff();
    if (value.show !== true) return promoOff();
    if (
      !hasExactly(value, [
        "show",
        "version",
        "delayMs",
        "kind",
        "code",
        "discount",
        "href",
        "text",
      ])
    ) {
      return promoOff();
    }

    const { version, delayMs, kind, code, discount } = value;
    if (kind !== "button" && kind !== "capture") return promoOff();
    if (typeof version !== "string" || !VERSION.test(version)) {
      return promoOff();
    }
    if (
      typeof delayMs !== "number" ||
      !Number.isSafeInteger(delayMs) ||
      delayMs < 0 ||
      delayMs > PROMO_MAX_DELAY_MS
    ) {
      return promoOff();
    }
    const text = parseText(value.text);
    if (text === null) return promoOff();
    // An address that is not one the setting could hold is a damaged answer:
    // no window, never a link to wherever it points.
    const href = parseHref(value.href);
    if (href === false) return promoOff();

    // A capture window never carries its code (it goes by e-mail), always
    // says its discount (the floating button names it), and leads nowhere. A
    // reply that breaks any of the three is damaged: no window, never a code
    // handed to a page that should not have it.
    if (kind === "capture") {
      if (code !== null || href !== null) return promoOff();
      if (!isRecord(discount) || !hasExactly(discount, ["type", "value"])) {
        return promoOff();
      }
      if (!isMeaningfulDiscount(discount.type, discount.value)) {
        return promoOff();
      }
      return {
        show: true,
        version,
        delayMs,
        kind,
        code: null,
        discount: {
          type: discount.type as PromoDiscount["type"],
          value: discount.value,
        },
        href: null,
        text,
      };
    }

    // The coupon is both or neither: a code with no discount to say, or a
    // discount with no code to keep, is not a window the route sends.
    if (code === null && discount === null) {
      return {
        show: true,
        version,
        delayMs,
        kind,
        code: null,
        discount: null,
        href,
        text,
      };
    }
    const cleanCode = normalizeCouponCode(code);
    if (cleanCode === null || cleanCode !== code) return promoOff();
    if (!isRecord(discount) || !hasExactly(discount, ["type", "value"])) {
      return promoOff();
    }
    if (!isMeaningfulDiscount(discount.type, discount.value)) {
      return promoOff();
    }
    return {
      show: true,
      version,
      delayMs,
      kind,
      code: cleanCode,
      discount: {
        type: discount.type as PromoDiscount["type"],
        value: discount.value,
      },
      href,
      text,
    };
  } catch {
    return promoOff();
  }
}
