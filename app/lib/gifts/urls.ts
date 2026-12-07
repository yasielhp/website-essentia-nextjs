import { getAppUrl } from "@/lib/env";

/**
 * TEMPORARY STUB of the gift contract (track T4a owns the real file).
 *
 * Where the bank sends the buyer back: the gifts page of her language.
 */
export function giftReturnUrls(locale: "es" | "en"): {
  success: string;
  cancel: string;
} {
  const path = locale === "es" ? "/es/regalos" : "/gifts";
  const base = `${getAppUrl()}${path}`;
  return { success: `${base}?gift=thanks`, cancel: `${base}?gift=cancelled` };
}
