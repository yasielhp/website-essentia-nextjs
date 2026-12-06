import { createHmac, timingSafeEqual } from "node:crypto";
import { signingSecret } from "@/lib/env";

/**
 * The link of the «payment not completed» email: a signed, expiring token for
 * ONE booking, which lets its owner pick the form up again with the same
 * values (`resumeBooking`, `app/lib/bookings/resume-booking.ts`). SERVER ONLY.
 *
 * Shape: `<payload>.<signature>`, both base64url. The payload is
 * `<booking id>|<expiry in Unix seconds>`; the signature is HMAC-SHA256 of
 * `booking-resume|<booking id>|<expiry>` under the secret that signs the
 * booking claim cookie (`signingSecret("booking-claim")`: `BOOKING_CLAIM_SECRET`,
 * else `OAUTH_STATE_SECRET`, else the service-role key).
 *
 * The secret is shared with the claim, the PURPOSE is not: a claim signs
 * `booking-claim|<id>` (`draft-claim.ts`) and this signs `booking-resume|…`,
 * so neither signature can be replayed as the other (the shapes differ too).
 * The token names a booking and proves the server wrote it for that booking
 * before its expiry; it carries nothing about her and grants no write.
 */

/** How long the link of the email works, from when the email is built. */
export const RESUME_TOKEN_TTL_MS = 72 * 60 * 60 * 1000;

/** Longer than any token this module makes; anything longer is not one. */
export const RESUME_TOKEN_MAX_LENGTH = 200;

const PURPOSE = "booking-resume";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

function signatureOf(bookingId: string, expiresAt: number): string {
  return createHmac("sha256", signingSecret("booking-claim"))
    .update(`${PURPOSE}|${bookingId}|${expiresAt}`)
    .digest("base64url");
}

/** The token for `bookingId`, valid for 72 hours from `now`. */
export function resumeTokenFor(bookingId: string, now: Date): string {
  const id = bookingId.toLowerCase();
  if (!UUID.test(id)) throw new Error("resumeTokenFor: not a booking id");
  const expiresAt = Math.floor((now.getTime() + RESUME_TOKEN_TTL_MS) / 1000);
  const payload = Buffer.from(`${id}|${expiresAt}`, "utf8").toString(
    "base64url",
  );
  return `${payload}.${signatureOf(id, expiresAt)}`;
}

/**
 * The booking id a token names, in lower case, when it is well formed, signed
 * here for that id and expiry, and not expired at `now`; null for anything
 * else (empty, too long, tampered, signed for another purpose, expired). Never
 * throws for a bad token; the signature is compared in constant time.
 */
export function verifyResumeToken(token: unknown, now: Date): string | null {
  if (typeof token !== "string") return null;
  if (token === "" || token.length > RESUME_TOKEN_MAX_LENGTH) return null;
  const parts = token.split(".");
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
  return id;
}

/**
 * Where the link takes her: the booking page in the language of the email
 * (`/booking` in English, `/es/reserva` in Spanish, as `i18n/routing.ts` has
 * them), on the app's own origin.
 */
export function resumeUrl(
  appUrl: string,
  locale: "en" | "es",
  token: string,
): string {
  const base = appUrl.replace(/\/+$/, "");
  const path = locale === "es" ? "/es/reserva" : "/booking";
  return `${base}${path}?resume=${encodeURIComponent(token)}`;
}
