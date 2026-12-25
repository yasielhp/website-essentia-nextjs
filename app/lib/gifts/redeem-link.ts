import { copyKeyFor } from "@/components/sections/gifts/catalog-items";
import { isGiftCode } from "./rules";

/**
 * The way from the emailed card to the booking form, with its code already in
 * place, and the code while it waits there for the payment step. Pure and
 * browser-safe: the email builds the address, the form reads it.
 *
 * The code is worth a session, so it travels in the FRAGMENT (`#gift=…`): a
 * browser never sends that part to a server, and the form takes it off the
 * address as soon as it has read it, before the analytics look at the page.
 * The service and the treatment go in the query, in the booking page's own
 * words, so those can be read in the analytics.
 */
export const GIFT_CODE_PARAM = "gift";

/** The booking page of each language (`routing.pathnames["/booking"]`). */
const BOOKING_PATH = { en: "/booking", es: "/es/reserva" } as const;

export function giftRedeemUrl({
  siteUrl,
  locale,
  serviceId,
  treatment,
  code,
}: {
  siteUrl: string;
  locale: "es" | "en";
  serviceId: string;
  /** The treatment's name as the card has it. */
  treatment: string;
  code: string;
}): string {
  const url = new URL(BOOKING_PATH[locale], siteUrl);
  url.searchParams.set("service", serviceId);
  const id = copyKeyFor(treatment);
  if (id) url.searchParams.set("treatment", id);
  url.hash = `${GIFT_CODE_PARAM}=${code}`;
  return url.toString();
}

/** A code as somebody types it: spaces and lower case do not matter. */
export function readGiftCode(text: string | null | undefined): string | null {
  const code = (text ?? "").replace(/\s+/g, "").toUpperCase();
  return isGiftCode(code) ? code : null;
}

/** The code of a card's link, or null. */
export function giftCodeFromHash(hash: string): string | null {
  return readGiftCode(
    new URLSearchParams(hash.replace(/^#/, "")).get(GIFT_CODE_PARAM),
  );
}

/**
 * Kept for the visit alone (`sessionStorage`), so a reload does not lose it
 * and a shared computer does not keep it. Every access is guarded: a private
 * window throws on the lookup itself, and a card must never break the form.
 */
const KEY = "essentia_gift:v1";

export function readHeldGiftCode(): string | null {
  try {
    return readGiftCode(sessionStorage.getItem(KEY));
  } catch {
    return null;
  }
}

export function holdGiftCode(code: string | null): void {
  try {
    if (code) sessionStorage.setItem(KEY, code);
    else sessionStorage.removeItem(KEY);
  } catch {}
}
