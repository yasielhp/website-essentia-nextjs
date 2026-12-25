/**
 * The ways the team says a sale was paid: at the desk, for a booking, a bonus
 * or a gift card. One list, so the screens, the actions and the assistants'
 * tools cannot drift apart. Pure and browser-safe.
 */

/** Money that changed hands at the counter. */
export const COUNTER_METHODS = ["cash", "card", "transfer", "other"] as const;

/**
 * Given away: 0 € collected and nothing owed. The list price stays on the
 * row, so what was given is still known.
 */
export const FREE_METHOD = "free";

/** What the team can choose. */
export const DESK_METHODS = [...COUNTER_METHODS, FREE_METHOD] as const;

export type DeskMethod = (typeof DESK_METHODS)[number];

/** Who may give something away: never a partner. */
export function canGiveFree(role: string | null | undefined): boolean {
  return role === "admin" || role === "staff";
}
