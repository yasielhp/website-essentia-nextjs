/**
 * TEMPORARY STUB of the gift contract (track T4a owns the real file).
 *
 * SERVER ONLY in the real one. Giftable: its session type is active, its
 * service is offered and the treatment is not hidden. The price is the
 * session type's, in whole cents.
 */

export type GiftGroup = "facial" | "body" | "experience";

export type GiftTreatment = {
  tierId: string;
  serviceId: string;
  /** In the locale asked for. */
  name: string;
  minutes: number;
  priceCents: number;
  group: GiftGroup;
};

/** Never throws: a failed read is an empty list. */
export async function giftableTreatments(
  locale: "es" | "en",
): Promise<GiftTreatment[]> {
  void locale;
  return [];
}
