import { normalizeCouponCode } from "./rules";

/**
 * The coupon a visitor is carrying, kept in her browser until the booking it
 * is for is paid (design 2026-11-28, section 6.1): a code that arrived in a
 * link (`?cupon=CODE`), came from the promotion window or was typed in the
 * payment step waits here for the step to ask about it.
 *
 * It is not a personal datum and needs no consent banner: a code is a word the
 * centre handed out, not something about her. And it is only a SUGGESTION: the
 * server judges the code again in the preview, at the last step and at the
 * checkout, so a stale or edited value can only cost her the discount, never
 * the centre money.
 *
 * Browser side, so it imports nothing from the server (`normalizeCouponCode`
 * is the pure rule that also reads the code on the server, and takes nothing
 * with it). Its OWN key, apart from the booking's (`booking-storage.ts`): the
 * booking's visit is wiped when the payment opens (the booking is made, there
 * is nothing half-finished), and the coupon must outlive that, for the day she
 * comes back from the bank and the booking is still waiting.
 *
 * Every access to the storage is inside a `try`: a private window, blocked
 * site data or a full disk throws on the lookup of `localStorage` itself, not
 * only on a read, and a coupon must never be what breaks the booking form.
 * `storage` is a parameter so a test can hand over one that throws.
 */

/** The `:v1` is the contract: bump it when the stored shape changes. */
export const APPLIED_CODE_KEY = "essentia_coupon:v1";

/** The query parameter of a coupon link: `…/reserva?cupon=BIENVENIDA10`. */
export const COUPON_URL_PARAM = "cupon";

/**
 * The code a booking was taken to the bank WITH, kept apart from the code she
 * holds. The confirmation page forgets a coupon only if it is the one that was
 * used: the code she holds may be another one (kept on purpose after a refusal
 * that depends on the treatment, or one the online discount beat), and paying
 * a booking that never used it must not take it from her.
 */
export const USED_CODE_KEY = "essentia_coupon_used:v1";

export type CodeStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** The browser's storage, or null when there is none or it cannot be touched. */
function browserStorage(): CodeStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * The code kept in this browser, in the form the server stores it, or null.
 * What is there is the browser's, so it is checked, not trusted: anything that
 * is not a code reads as no code. Reading never writes.
 */
export function readAppliedCode(
  storage: CodeStorage | null = browserStorage(),
): string | null {
  try {
    return normalizeCouponCode(storage?.getItem(APPLIED_CODE_KEY));
  } catch {
    return null;
  }
}

/** Keeps `code` for the next visit to the payment step. False when it was not kept. */
export function writeAppliedCode(
  code: string,
  storage: CodeStorage | null = browserStorage(),
): boolean {
  const valid = normalizeCouponCode(code);
  if (valid === null) return false;
  try {
    if (!storage) return false;
    storage.setItem(APPLIED_CODE_KEY, valid);
    return true;
  } catch {
    return false;
  }
}

/** Forgets the code: she removed it, it does not work, or the booking is paid. */
export function clearAppliedCode(
  storage: CodeStorage | null = browserStorage(),
): void {
  try {
    storage?.removeItem(APPLIED_CODE_KEY);
  } catch {}
}

/**
 * The code of a coupon link, or null. Takes what `useSearchParams()` returns
 * (anything with `get`) or a query string, with or without its `?`. The shape
 * is checked like any code: a lower-case link from a mail client still works,
 * and anything that is not a code (an empty value, a sentence, markup) is
 * ignored as if the parameter were not there.
 */
export function codeFromSearch(
  search: string | { get(name: string): string | null } | null | undefined,
): string | null {
  if (search === null || search === undefined) return null;
  try {
    const params =
      typeof search === "string" ? new URLSearchParams(search) : search;
    return normalizeCouponCode(params.get(COUPON_URL_PARAM));
  } catch {
    return null;
  }
}

/**
 * Notes that the booking is going to the bank with `code` applied, for
 * `settleUsedCode` to find on the confirmation page. False when it was not kept
 * (a private window): then nothing is forgotten after the payment, which costs
 * her a coupon that is asked about again and refused as used, never one lost.
 */
export function rememberUsedCode(
  code: string,
  storage: CodeStorage | null = browserStorage(),
): boolean {
  const valid = normalizeCouponCode(code);
  if (valid === null) return false;
  try {
    if (!storage) return false;
    storage.setItem(USED_CODE_KEY, valid);
    return true;
  } catch {
    return false;
  }
}

/**
 * She came back from the bank without paying: that attempt is over, and the
 * code it noted as used is not one a later payment may forget on its behalf.
 */
export function clearUsedCode(
  storage: CodeStorage | null = browserStorage(),
): void {
  try {
    storage?.removeItem(USED_CODE_KEY);
  } catch {}
}

/** The code the booking went to the bank with, or null. */
export function readUsedCode(
  storage: CodeStorage | null = browserStorage(),
): string | null {
  try {
    return normalizeCouponCode(storage?.getItem(USED_CODE_KEY));
  } catch {
    return null;
  }
}

/**
 * The booking is paid: the coupon it used is spent. Forgets the code she holds
 * ONLY if it is that one, then forgets which one was used. Any other code she
 * holds stays: a coupon that did not apply to this booking is still hers for
 * the next. With nothing noted as used, nothing is forgotten.
 *
 *  - `cleared`: she held the code the booking used, and it is gone;
 *  - `kept`: the code she holds, if any, is another one, and is left alone;
 *  - `none`: nothing was noted as used.
 */
export function settleUsedCode(
  storage: CodeStorage | null = browserStorage(),
): "cleared" | "kept" | "none" {
  const used = readUsedCode(storage);
  let outcome: "cleared" | "kept" | "none" = "none";
  if (used !== null) {
    if (readAppliedCode(storage) === used) {
      clearAppliedCode(storage);
      outcome = "cleared";
    } else {
      outcome = "kept";
    }
  }
  try {
    storage?.removeItem(USED_CODE_KEY);
  } catch {}
  return outcome;
}
