import type { DashboardLocation } from "../_shared/location-options";
import { amountPaidOf, type NewPaymentValue } from "../_shared/payment-fields";

/**
 * When the desk may charge a booking BY PAYMENT LINK (point 2.5 of the
 * corrections): the booking is made «pendiente de pago» and the client pays it
 * on a page of her own. The server accepts it only for the centre, with a
 * session type, a day and an hour and no money taken at the counter
 * (`createDeskBookingCore`), and answers `invalid` to anything else; so the
 * screen asks the SAME question first, and says why when the answer is no.
 *
 * Pure and apart from the form's reducer, which uses it to drop the switch
 * when a change takes away what it needed.
 */

/** What the question needs of the draft. */
export type PayLinkDraft = {
  location: DashboardLocation | "";
  tierId: string;
  selectedDate: Date | null;
  selectedTime: string;
  /** The bonus the booking draws a session from, if the desk accepted one. */
  bonusId: string | null;
  payment: NewPaymentValue;
};

/** Why a link cannot be used, in the order the screen would fix them. */
export type PayLinkBlocker =
  "not_centre" | "no_tier" | "no_hour" | "bonus" | "money";

/** Every blocker, for the words test. */
export const PAY_LINK_BLOCKERS: readonly PayLinkBlocker[] = [
  "not_centre",
  "no_tier",
  "no_hour",
  "bonus",
  "money",
];

/**
 * Money noted at the counter: a status other than «pendiente» or any amount.
 * Even «Pagado» with nothing typed counts: it is a choice the desk made and
 * the link would silently replace it.
 */
export function hasCounterMoney(payment: NewPaymentValue): boolean {
  // Nothing chosen yet is not a note of money.
  if (payment.status === "") return false;
  return payment.status !== "pending" || amountPaidOf(payment) > 0;
}

/** The first thing in the way, or null when a link can be used. */
export function payLinkBlocker(draft: PayLinkDraft): PayLinkBlocker | null {
  if (draft.location !== "centro") return "not_centre";
  if (!draft.tierId) return "no_tier";
  if (!draft.selectedDate || !draft.selectedTime) return "no_hour";
  if (draft.bonusId) return "bonus";
  if (hasCounterMoney(draft.payment)) return "money";
  return null;
}

export function payLinkAvailable(draft: PayLinkDraft): boolean {
  return payLinkBlocker(draft) === null;
}
