import type { PayPageReady } from "@/lib/bookings/pay-page";
import type { RedsysFormData } from "../steps/payment-overlay";

/**
 * What the payment page of a payment link sends to the checkout and what it
 * does with the answer, away from the markup (pure, so a test can read both).
 *
 * The request carries the token the page was opened with and
 * `expectedChargeCents`, which is EXACTLY the total the page shows
 * (`totalCents`, computed on the server by `loadPayPage` the way the checkout
 * computes it): with a link the checkout requires it and opens nothing for any
 * other figure. `email`, `name`, `description`, `date`, `time` and `phone` only
 * feed the Redsys form and the success address; the price is never read from
 * them.
 */

/** The address of the checkout, written out: this file must not import the route. */
export const CHECKOUT_URL = "/api/checkout/booking-session";

export type CheckoutRequestBody = {
  bookingId: string;
  payToken: string;
  expectedChargeCents: number;
  /** The page's language: where the bank sends her back, written in it. */
  locale: "en" | "es";
  email: string;
  name: string;
  description: string;
  date: string;
  time: string;
  phone?: string;
};

/** The body of the request for this booking, with the shown total in cents. */
export function checkoutBody(ready: PayPageReady): CheckoutRequestBody {
  const { checkout } = ready;
  return {
    bookingId: ready.bookingId,
    payToken: ready.token,
    expectedChargeCents: ready.totalCents,
    locale: ready.locale,
    email: checkout.email,
    name: checkout.name,
    description: checkout.description,
    date: checkout.date,
    time: checkout.time,
    ...(checkout.phone ? { phone: checkout.phone } : {}),
  };
}

/** The figures of the price block, all from the cents the server handed over. */
export type PayLines = {
  listCents: number;
  /** What paying online takes off, in cents; 0 when nothing (no line is drawn). */
  discountCents: number;
  /** The percentage of that discount, for its label; 0 when there is none. */
  percent: number;
  totalCents: number;
};

/**
 * The lines to draw. The discount is the difference of the two figures the
 * server computed, never a percentage applied here: the total shown is the
 * server's own number, and a discount line that is not there is not drawn.
 */
export function payLines(ready: {
  listCents: number;
  totalCents: number;
  onlineDiscountPercent: number;
}): PayLines {
  const discountCents = Math.max(0, ready.listCents - ready.totalCents);
  return {
    listCents: ready.listCents,
    discountCents,
    percent: discountCents > 0 ? ready.onlineDiscountPercent : 0,
    totalCents: ready.totalCents,
  };
}

/** Whole cents as euros for `formatPrice`, which takes a number of euros. */
export const centsToEuros = (cents: number): number => cents / 100;

/**
 * What came of asking the checkout to open the payment.
 *
 *  - `redsys`: hand this form to the bank.
 *  - `paid`, `closed`, `invalid`: the booking, or the link, is not payable any
 *    more; the page changes to that state.
 *  - `changed`: the total is no longer what she was shown; nothing was charged
 *    and she reloads the page to see the new one.
 *  - `failed`: anything else (the checkout was busy, the bank form could not
 *    be made, the network). Nothing was charged and she may try again.
 */
export type PayOutcome =
  | { kind: "redsys"; formData: RedsysFormData }
  | { kind: "paid" }
  | { kind: "closed" }
  | { kind: "invalid" }
  | { kind: "changed" }
  | { kind: "failed" };

const STRING_FIELDS = [
  "formUrl",
  "Ds_MerchantParameters",
  "Ds_Signature",
  "Ds_SignatureVersion",
  "orderId",
] as const;

function redsysForm(body: unknown): RedsysFormData | null {
  if (typeof body !== "object" || body === null) return null;
  const record = body as Record<string, unknown>;
  for (const field of STRING_FIELDS) {
    const value = record[field];
    if (typeof value !== "string" || value === "") return null;
  }
  return {
    formUrl: record.formUrl as string,
    Ds_MerchantParameters: record.Ds_MerchantParameters as string,
    Ds_Signature: record.Ds_Signature as string,
    Ds_SignatureVersion: record.Ds_SignatureVersion as string,
    orderId: record.orderId as string,
  };
}

/**
 * The checkout's answer as an outcome. The codes are the route's own words
 * (`already_paid`, `not_open`, `changed`, `not_yours`), written out; a 409
 * with no code is the route's «Booking is no longer open» (a cancelled
 * booking). An answer this build does not know is `failed`: nothing was
 * charged.
 */
export function outcomeOf(status: number, body: unknown): PayOutcome {
  const code =
    typeof body === "object" && body !== null
      ? (body as { code?: unknown }).code
      : undefined;
  if (status >= 200 && status < 300) {
    const formData = redsysForm(body);
    return formData ? { kind: "redsys", formData } : { kind: "failed" };
  }
  if (status === 403 && code === "not_yours") return { kind: "invalid" };
  if (status === 409) {
    if (code === "already_paid") return { kind: "paid" };
    if (code === "not_open") return { kind: "closed" };
    if (code === "changed") return { kind: "changed" };
    if (code === undefined) return { kind: "closed" };
  }
  return { kind: "failed" };
}

/**
 * Whether the pay button may be pressed: the Terms box is ticked, a request
 * is not already running and the bank's window is not already open. The same
 * test decides the button's `disabled` and guards the click, so a double
 * press or a press with the box unticked asks the checkout for nothing.
 */
export function canPay(state: {
  accepted: boolean;
  opening: boolean;
  overlayOpen: boolean;
}): boolean {
  return state.accepted && !state.opening && !state.overlayOpen;
}

/** What the page does with an outcome. */
export type PayEffect =
  /** Show the bank's window with this form. */
  | { kind: "overlay"; formData: RedsysFormData }
  /** Swap the page to a state that is not a payment. */
  | { kind: "terminal"; state: "paid" | "closed" | "invalid" }
  /** Stay, with this message (`payLink.errors.<error>`). */
  | { kind: "error"; error: "changed" | "failed" };

export function effectOf(outcome: PayOutcome): PayEffect {
  switch (outcome.kind) {
    case "redsys":
      return { kind: "overlay", formData: outcome.formData };
    case "paid":
    case "closed":
    case "invalid":
      return { kind: "terminal", state: outcome.kind };
    case "changed":
      return { kind: "error", error: "changed" };
    case "failed":
      return { kind: "error", error: "failed" };
  }
}

/**
 * Asks the checkout to open the payment of this booking. Never throws: a
 * network failure, an answer that is not JSON or any status this page does not
 * know is `failed`. `fetchImpl` is the test's way in.
 */
export async function openPayment(
  ready: PayPageReady,
  fetchImpl: typeof fetch = fetch,
): Promise<PayOutcome> {
  try {
    const res = await fetchImpl(CHECKOUT_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(checkoutBody(ready)),
    });
    const body: unknown = await res.json().catch(() => null);
    return outcomeOf(res.status, body);
  } catch {
    return { kind: "failed" };
  }
}
