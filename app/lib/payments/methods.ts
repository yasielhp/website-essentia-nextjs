/**
 * The ways money is taken at the centre. `DESK_METHODS` is what the team may
 * choose when recording it.
 */
export const COUNTER_METHODS = ["cash", "card", "transfer", "other"] as const;

export const DESK_METHODS = [...COUNTER_METHODS] as const;
