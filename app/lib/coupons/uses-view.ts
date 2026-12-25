import type { CouponUse } from "./read";

/** What the uses of a coupon can be narrowed by; "" or absent is all. */
export type UseFilters = Partial<Record<"query" | "status", string>>;

type Row = Pick<CouponUse, "email" | "bookingStatus" | "live">;

/**
 * The state a use is filtered by: its booking's, with every one that no longer
 * counts together, as the table says them ("not counted as a use").
 */
export const stateOfUse = (use: Row): string =>
  use.live ? (use.bookingStatus ?? "unknown") : "cancelled";

/** The states worth offering: those some use is in, in the order they come. */
export function offeredStates(uses: readonly Row[]): string[] {
  return [...new Set(uses.map(stateOfUse))];
}

/** Whether a use has the address typed (a part of it) and the state chosen. */
export function passesFilters(
  use: Row,
  { query, status }: UseFilters,
): boolean {
  const term = (query ?? "").trim().toLowerCase();
  return (
    (!term || use.email.toLowerCase().includes(term)) &&
    (!status || stateOfUse(use) === status)
  );
}
