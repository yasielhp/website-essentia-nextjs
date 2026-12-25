/**
 * The address that opens a booking's transaction: the transactions screen with
 * its sheet already open. Written here because two screens must agree on the
 * parameter: the booking that links and the list that reads it.
 */
export const TRANSACTION_BOOKING_PARAM = "booking";

export const TRANSACTIONS_PATH = "/dashboard/transactions";

export function transactionHref(bookingId: string): string {
  return `${TRANSACTIONS_PATH}?${TRANSACTION_BOOKING_PARAM}=${encodeURIComponent(bookingId)}`;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The booking the address asks for, or null for none or for anything else. */
export function requestedBooking(params: {
  get(name: string): string | null;
}): string | null {
  const id = params.get(TRANSACTION_BOOKING_PARAM);
  return id && UUID.test(id) ? id : null;
}
