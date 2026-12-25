import { clientDuration, type TierLengths } from "./announced";

/**
 * `clientDuration` for a booking known by its id, with the database handed in
 * (the service key's, or the browser's for a client's own bookings).
 *
 * A read of its own, apart from the one that finds the booking, and it FAILS
 * OPEN to the stored length: an email or a cancellation is never lost because
 * the advertised length could not be read (the column missing included).
 */
export async function readClientDuration<T extends string | null | undefined>(
  db: unknown,
  bookingId: string,
  stored: T,
): Promise<T | string> {
  if (!stored || !bookingId) return stored;
  try {
    const { data, error } = await (db as Reader)
      .from("bookings")
      .select("service_tiers(duration_minutes, announced_minutes)")
      .eq("id", bookingId)
      .maybeSingle();
    if (error) return stored;
    const embedded = (data as { service_tiers?: unknown } | null)
      ?.service_tiers;
    const tier = (Array.isArray(embedded) ? embedded[0] : embedded) as
      TierLengths | null | undefined;
    return clientDuration(stored, tier);
  } catch {
    return stored;
  }
}

/** The one query it makes: any of the site's database clients can answer it. */
type Reader = {
  from(table: string): {
    select(columns: string): {
      eq(
        column: string,
        value: string,
      ): {
        maybeSingle(): PromiseLike<{ data: unknown; error: unknown }>;
      };
    };
  };
};
