import type { RedsysFormData } from "@/components/sections/booking/steps/payment-overlay";
import type { GiftPayload } from "./form-model";

/**
 * The page's side of the gift payment: ask the checkout for the Redsys form,
 * and say in the buyer's terms why it did not give one.
 *
 * The route answers the form and nothing else (no order echo), and refuses
 * with a short `error` word: a switch that is off (404 `gifts_not_on_sale`),
 * a treatment that cannot be given (400 `not_giftable`), a price that is no
 * longer the one she was shown (409 `price_changed`), a caller that asked too
 * often (429 `rate_limited`), a body it will not take (400 `invalid`).
 * Each is its own message on the page; anything else is the generic one.
 * Pure but for the `fetch` it is handed, and it never logs what it sends: the
 * recipient's name and address belong to somebody who never filled this in.
 */

export const GIFT_CHECKOUT_PATH = "/api/checkout/gift-session";

/** Each is a key of `gifts.form.checkoutErrors`. */
export type GiftCheckoutError =
  | "notOnSale"
  | "rateLimited"
  | "notGiftable"
  | "priceChanged"
  | "invalid"
  | "generic";

/** The message a refusal comes to, from its status and its `error` word. */
export function checkoutErrorKey(
  status: number,
  body: unknown,
): GiftCheckoutError {
  const word =
    body && typeof body === "object" && "error" in body
      ? (body as { error: unknown }).error
      : null;
  if (status === 404 && word === "gifts_not_on_sale") return "notOnSale";
  if (status === 429 && word === "rate_limited") return "rateLimited";
  if (status === 400 && word === "not_giftable") return "notGiftable";
  if (status === 409 && word === "price_changed") return "priceChanged";
  if (status === 400 && word === "invalid") return "invalid";
  return "generic";
}

/** Whether an answer is the form Redsys is sent, with every field it needs. */
export function isRedsysForm(value: unknown): value is RedsysFormData {
  if (!value || typeof value !== "object") return false;
  const form = value as Record<string, unknown>;
  return [
    "formUrl",
    "Ds_MerchantParameters",
    "Ds_Signature",
    "Ds_SignatureVersion",
  ].every((key) => typeof form[key] === "string" && form[key] !== "");
}

export type GiftCheckoutResult =
  { ok: true; form: RedsysFormData } | { ok: false; error: GiftCheckoutError };

export async function startGiftCheckout(
  payload: GiftPayload,
  doFetch: typeof fetch = fetch,
): Promise<GiftCheckoutResult> {
  try {
    const res = await doFetch(GIFT_CHECKOUT_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok)
      return { ok: false, error: checkoutErrorKey(res.status, body) };
    if (!isRedsysForm(body)) return { ok: false, error: "generic" };
    return { ok: true, form: body };
  } catch {
    // No answer at all: nothing is known about the payment but that it did
    // not start, and the page says so in its one generic sentence.
    return { ok: false, error: "generic" };
  }
}
