/**
 * The notes of a booking made on the public form: the line the server adds so
 * staff know at a glance how it is paid, then what she wrote. Pure.
 *
 * `notesOf` writes them (`public-booking.ts`); `ownNotesOf` takes her words
 * back out, for a booking picked up again from the «payment not completed»
 * email (`resumeBooking`), so the new booking does not carry the line twice.
 */

/** Staff need to know at a glance whether the money is still to be collected. */
export const PAYMENT_NOTE = "Pago: 100% online al reservar";

/** The notes column of a web booking: the payment line, then hers. */
export const notesOf = (notes: string | null): string =>
  [PAYMENT_NOTE, notes?.trim() || null].filter(Boolean).join("\n\n");

/** What she wrote, without the payment line the server put before it. */
export function ownNotesOf(stored: string | null | undefined): string {
  const text = (stored ?? "").trim();
  if (!text.startsWith(PAYMENT_NOTE)) return text;
  return text.slice(PAYMENT_NOTE.length).trim();
}
