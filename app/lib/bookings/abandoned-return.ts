/**
 * The address the bank sends a client back to when she did not pay, read by the
 * booking form: `/booking?payment=cancel&bookingId=<id>` (the checkout's
 * `cancelUrl`). Pure and client-safe, so the form's decision (is this a return
 * from the bank, and which booking did she leave there) is tested on its own;
 * the release itself is a server action (`releaseAbandonedBooking`).
 *
 * What is read is the address, which anybody can write: it only NAMES a booking
 * to ask the server about. The server acts on it only if this browser holds that
 * booking's claim and it is waiting for its payment with no money.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The two parameters of a return from the bank, and no others. */
export const RETURN_PARAMS = ["payment", "bookingId"] as const;

/** Anything with `get`, as `useSearchParams()` and `URLSearchParams` have. */
type Params = { get(name: string): string | null };

/**
 * The booking left at the bank, in lower case, or null. Only `payment=cancel`
 * with a booking id of the right shape counts: a `payment=success`, a missing
 * or malformed id, or any other value is not a return she left behind.
 */
export function abandonedBookingFromSearch(
  search: string | Params | null | undefined,
): string | null {
  if (search === null || search === undefined) return null;
  try {
    const params =
      typeof search === "string" ? new URLSearchParams(search) : search;
    if (params.get("payment") !== "cancel") return null;
    const id = params.get("bookingId")?.trim() ?? "";
    return UUID.test(id) ? id.toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * The same address without the two parameters of a return, every other one
 * kept (`service`, `treatment`, `cupon`…) in its order, and the path and the
 * fragment as they were. So that reloading the page, or sharing it, does not
 * ask the bank's question again.
 */
export function withoutReturnParams(
  pathname: string,
  search: string,
  hash = "",
): string {
  let rest = "";
  try {
    const params = new URLSearchParams(search);
    for (const key of RETURN_PARAMS) params.delete(key);
    rest = params.toString();
  } catch {
    rest = "";
  }
  return `${pathname}${rest ? `?${rest}` : ""}${hash}`;
}
