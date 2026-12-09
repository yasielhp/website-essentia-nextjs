import { createHmac, timingSafeEqual } from "node:crypto";
import { signingSecret } from "@/lib/env";

/**
 * The link the team sends so a client can pay a booking the team made for her
 * («pendiente de pago», point 2.5 of the corrections): a signed, expiring token
 * for ONE booking. SERVER ONLY.
 *
 * Shape: `<payload>~<signature>`, both base64url, joined by a TILDE and never a
 * dot: the token is a path segment of the payment page, and `proxy.ts`'s matcher
 * skips every path that has a dot (it takes it for a file), which would leave the
 * page without its locale and answer 404. The payload is
 * `<booking id>|<expiry in Unix seconds>`; the signature is HMAC-SHA256 of
 * `booking-pay|<booking id>|<expiry>` under the secret that signs the booking
 * claim cookie (`signingSecret("booking-claim")`).
 *
 * The secret is shared with the claim and with the «payment not completed»
 * link (`resume-token.ts`), the PURPOSE is not: each signs its own prefix, so
 * none of the three can be replayed as another (the shapes differ too).
 *
 * WHAT IT GRANTS: to open ONE Redsys checkout for that booking, at the price
 * the server computes, while the booking is still open (the checkout judges
 * that again) and until the token's expiry. It does NOT stand for the claim
 * cookie: a claim also lets a browser release the booking at the bank's cancel
 * address and apply a coupon, and a link sent over WhatsApp must do neither.
 * Nothing mints a claim from a token.
 *
 * Unlike the resume link the expiry is chosen by the caller (it is the lesser
 * of 24 hours and the start of the session: `payment-link.ts`), and the cron
 * that releases an unpaid link booking reads the same expiry from the booking's
 * history, not from the token.
 */

/** Longer than any token this module makes; anything longer is not one. */
export const PAY_TOKEN_MAX_LENGTH = 200;

const PURPOSE = "booking-pay";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

function signatureOf(bookingId: string, expiresAt: number): string {
  return createHmac("sha256", signingSecret("booking-claim"))
    .update(`${PURPOSE}|${bookingId}|${expiresAt}`)
    .digest("base64url");
}

/** The token for `bookingId`, valid until `expiresAt` (whole seconds). */
export function payTokenFor(bookingId: string, expiresAt: Date): string {
  const id = bookingId.toLowerCase();
  if (!UUID.test(id)) throw new Error("payTokenFor: not a booking id");
  const seconds = Math.floor(expiresAt.getTime() / 1000);
  if (!Number.isSafeInteger(seconds) || seconds <= 0) {
    throw new Error("payTokenFor: not an instant");
  }
  const payload = Buffer.from(`${id}|${seconds}`, "utf8").toString("base64url");
  return `${payload}~${signatureOf(id, seconds)}`;
}

export type PayTokenClaim = { bookingId: string; expiresAt: Date };

/**
 * The booking a token names, in lower case, and when it expires, when it is
 * well formed, signed here for that id and expiry, and not expired at `now`;
 * null for anything else (empty, too long, tampered, signed for another
 * purpose, expired). Never throws for a bad token; the signature is compared
 * in constant time.
 */
export function verifyPayToken(
  token: unknown,
  now: Date,
): PayTokenClaim | null {
  if (typeof token !== "string") return null;
  if (token === "" || token.length > PAY_TOKEN_MAX_LENGTH) return null;
  const parts = token.split("~");
  if (parts.length !== 2) return null;
  const [payload, given] = parts as [string, string];
  if (!BASE64URL.test(payload) || !BASE64URL.test(given)) return null;

  const decoded = Buffer.from(payload, "base64url").toString("utf8");
  // A payload that does not re-encode to itself was not made here.
  if (Buffer.from(decoded, "utf8").toString("base64url") !== payload) {
    return null;
  }
  const match = /^([0-9a-f-]{36})\|(\d{1,12})$/.exec(decoded);
  if (!match) return null;
  const [, id, seconds] = match as unknown as [string, string, string];
  if (!UUID.test(id)) return null;
  const expiresAt = Number(seconds);
  if (!Number.isSafeInteger(expiresAt)) return null;

  const expected = Buffer.from(signatureOf(id, expiresAt));
  const offered = Buffer.from(given);
  if (offered.length !== expected.length) return null;
  if (!timingSafeEqual(offered, expected)) return null;

  if (now.getTime() >= expiresAt * 1000) return null;
  return { bookingId: id, expiresAt: new Date(expiresAt * 1000) };
}

/** Whether `token` is a live pay token for exactly this booking. */
export function payTokenIsFor(
  token: unknown,
  bookingId: string,
  now: Date,
): boolean {
  const claim = verifyPayToken(token, now);
  return claim !== null && claim.bookingId === bookingId.toLowerCase();
}

/**
 * Where the link takes her: the payment page in her language
 * (`/booking/pay/<token>` in English, `/es/reserva/pagar/<token>` in Spanish,
 * as `i18n/routing.ts` has them), on the app's own origin.
 */
export function payUrl(
  appUrl: string,
  locale: "en" | "es",
  token: string,
): string {
  const base = appUrl.replace(/\/+$/, "");
  const path = locale === "es" ? "/es/reserva/pagar/" : "/booking/pay/";
  return `${base}${path}${encodeURIComponent(token)}`;
}
