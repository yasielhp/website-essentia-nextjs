/**
 * Which price the dashboard's edit screen stands on. Pure, and imported by the
 * screen AND by the save (`[id]/edit/save-booking.ts`), so the two can never
 * disagree about whether the booking is priced again.
 *
 * A booking's stored `price_eur` is not always its session type's list price:
 * a web booking carries the online discount, and one with a coupon carries the
 * price after it (list 50 €, coupon −7 €, stored 43 €). The screen used to
 * seed "Paid in full" from the LIST price of the chosen session type, so
 * choosing "Paid" on that booking filled in 50 and saving it wrote paid 50
 * against a price of 43: the ledger counted the discount as income. The stored
 * price stands until the person changes the session type or the place; then
 * the new combination's list price applies, and the save writes it (that is
 * the decision to price it again, and staff took it).
 */

/** What decides the price: the session type and the place of the session. */
export type PriceChoice = { tierId: string; location: string };

/** The booking as it was loaded: its choice, and the price stored with it. */
export type StoredPricing = PriceChoice & {
  /** `bookings.price_eur` as the database returns it (a number or a string). */
  priceEur: number | string | null;
};

/**
 * Whether saving works the price out again: the session type or the place
 * changed, or nothing is known of the booking as it was. Otherwise the stored
 * price stands.
 */
export function repricedOnEdit(
  original: PriceChoice | null,
  now: PriceChoice,
): boolean {
  return (
    !original ||
    now.tierId !== original.tierId ||
    now.location !== original.location
  );
}

/**
 * A stored price as euros, or null when the row has none. Null, blank and
 * unreadable are "no price recorded" and must NOT become 0 (`Number(null)` and
 * `Number("")` are both 0, which would turn an unknown price into a free one).
 * A recorded 0 is kept: it is what the booking costs, and the list price
 * would be the same overstatement this exists to avoid.
 */
export function storedPriceOf(
  raw: number | string | null | undefined,
): number | null {
  if (raw == null) return null;
  if (typeof raw === "string" && raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * The price "Paid in full" is prefilled with. `listPrice` is the session type's
 * price for the chosen place, null when no session type is chosen.
 */
export function paymentSeedPrice({
  original,
  now,
  listPrice,
}: {
  original: StoredPricing | null;
  now: PriceChoice;
  listPrice: number | null;
}): number | null {
  if (!original || repricedOnEdit(original, now)) return listPrice;
  return storedPriceOf(original.priceEur) ?? listPrice;
}
