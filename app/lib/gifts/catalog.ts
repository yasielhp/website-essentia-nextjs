import { getAdminClient } from "@/lib/insforge-admin";
import { eurosToCents } from "@/lib/gifts/rules";
import { readServiceState } from "@/lib/services/read-state";
import { isOffered } from "@/lib/services/state";
import { treatmentForTier } from "@/lib/treatments/match";
import { toTierSnapshot } from "@/lib/treatments/prices";
import {
  TREATMENTS_OF,
  hiddenTreatmentIds,
  type TreatmentFamily,
} from "@/lib/treatments/visibility";
import { announcedMinutes } from "@/lib/session-types/announced";

/**
 * What can be given as a gift: SERVER ONLY (it holds the service key's
 * client). Both the page's catalogue (`giftableTreatments`) and the checkout
 * (`findGiftableTier`) go through `readGiftables`, so the page can never offer
 * what the checkout would refuse, or the other way round.
 *
 * GIFTABLE means all of: the session type is active; its service is OFFERED
 * (shown and bookable on the website: `isOffered`); and its treatment is not
 * hidden (the rule of the treatment pages: its session types are all switched
 * off, `hiddenTreatmentIds`). The price is the session type's, the centre's
 * price falling back to the web one (the booking form list's rule), in whole
 * cents: no online discount, no coupon, no bonus on gifts. The IV protocols
 * are NOT given as gifts (a medical service that starts from an assessment;
 * the plan lists faciales, corporales and experiencias only).
 *
 * Read with the SERVICE key and live, never from the site's cache: the answer
 * decides what a client is charged. A read that fails offers nothing.
 */

type Db = ReturnType<typeof getAdminClient>["database"];

export type GiftTreatment = {
  tierId: string;
  serviceId: string;
  name: string;
  minutes: number;
  priceCents: number;
  group: "facial" | "body" | "experience";
};

/** The services whose treatments are given as gifts, and the group of each. */
const GIFT_SERVICES: Partial<
  Record<string, { family: TreatmentFamily; group: GiftTreatment["group"] }>
> = {
  "facial-therapies": { family: "facial-therapies", group: "facial" },
  "manual-therapies": { family: "manual-therapies", group: "body" },
};

export const GIFT_SERVICE_IDS: readonly string[] = Object.keys(GIFT_SERVICES);

/**
 * The group a treatment is filed under. The «Essentia Signature» experience
 * is a group of its own; everything else follows its service (a facial is a
 * facial, a manual therapy is a body treatment). `null` for a service whose
 * treatments are not given.
 */
export function giftGroupOf(
  serviceId: string,
  label: string,
): GiftTreatment["group"] | null {
  const service = GIFT_SERVICES[serviceId];
  if (!service) return null;
  const plain = label.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  if (plain.includes("signature") && !plain.includes("kinea")) {
    return "experience";
  }
  return service.group;
}

const asPositive = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
};

type TierRow = {
  id: string;
  service_id: string;
  label: string | null;
  duration_minutes: number | string | null;
  announced_minutes?: number | string | null;
  price_eur: number | string | null;
  price_center_eur: number | string | null;
  active: boolean | null;
  sort_order: number | null;
};

/** One session type as a giftable treatment, or null when it cannot be one. */
export function toGiftTreatment(row: TierRow): GiftTreatment | null {
  const label = typeof row.label === "string" ? row.label.trim() : "";
  if (!label || row.active !== true) return null;
  const group = giftGroupOf(row.service_id, label);
  if (!group) return null;
  // A gift card is read by its buyer and its recipient: the advertised length.
  const minutes = announcedMinutes(row);
  if (minutes === null) return null;
  const eur = asPositive(row.price_center_eur) ?? asPositive(row.price_eur);
  if (eur === null) return null;
  const priceCents = eurosToCents(eur);
  if (!Number.isSafeInteger(priceCents) || priceCents <= 0) return null;
  return {
    tierId: row.id,
    serviceId: row.service_id,
    name: label,
    minutes,
    priceCents,
    group,
  };
}

/**
 * The giftable session types of ONE service, or `"failed"` when the database
 * did not answer. A service that is not given, or not offered, has none.
 */
async function readServiceGiftables(
  db: Db,
  serviceId: string,
  sortLocale: string,
): Promise<GiftTreatment[] | "failed"> {
  const service = GIFT_SERVICES[serviceId];
  if (!service) return [];
  const state = await readServiceState(db, serviceId);
  if (state === "failed") return "failed";
  if (!state || !isOffered(state)) return [];

  let read: { data: unknown; error: unknown };
  try {
    read = await db
      .from("service_tiers")
      .select(
        "id, service_id, label, duration_minutes, announced_minutes, price_eur, price_center_eur, active, sort_order",
      )
      .eq("service_id", serviceId)
      .order("sort_order");
  } catch {
    return "failed";
  }
  if (read.error || !Array.isArray(read.data)) return "failed";
  const rows = read.data as TierRow[];

  // The treatments the site hides: every session type of theirs switched off.
  const hidden = hiddenTreatmentIds(
    TREATMENTS_OF[service.family],
    toTierSnapshot(rows),
  );

  const found: GiftTreatment[] = [];
  for (const row of rows) {
    const gift = toGiftTreatment(row);
    if (!gift) continue;
    const treatment = treatmentForTier(
      TREATMENTS_OF[service.family],
      gift.name,
    );
    if (treatment && hidden.includes(treatment.id)) continue;
    found.push(gift);
  }
  // The rows came ordered by `sort_order`; the position in them is that order,
  // and a name breaks a tie in the reader's own alphabet.
  const position = new Map(rows.map((row, index) => [row.id, index]));
  return found.sort(
    (a, b) =>
      position.get(a.tierId)! - position.get(b.tierId)! ||
      a.name.localeCompare(b.name, sortLocale),
  );
}

/**
 * Every giftable treatment, the database handed in so a test runs without
 * one. `null` when ANY service could not be read: the caller decides (the page
 * shows none, the checkout refuses), and a half answer is never given.
 */
export async function readGiftables(
  db: Db,
  locale: "es" | "en",
): Promise<GiftTreatment[] | null> {
  const lists = await Promise.all(
    GIFT_SERVICE_IDS.map((id) => readServiceGiftables(db, id, locale)),
  );
  if (lists.some((list) => list === "failed")) return null;
  return (lists as GiftTreatment[][]).flat();
}

/**
 * The treatments the gifts page lists, in the language of its reader. Never
 * throws: a failed read is an empty list.
 */
export async function giftableTreatments(
  locale: "es" | "en",
): Promise<GiftTreatment[]> {
  try {
    return (await readGiftables(getAdminClient().database, locale)) ?? [];
  } catch {
    return [];
  }
}

/**
 * One session type, if it can be given right now: `"failed"` when the
 * database did not answer, `null` when it is not giftable (no such session
 * type, off, its service not on offer, its treatment hidden, not a gift
 * service). The checkout asks this, so the price it charges is this one.
 */
export async function findGiftableTier(
  db: Db,
  tierId: string,
): Promise<GiftTreatment | "failed" | null> {
  let read: { data: unknown; error: unknown };
  try {
    read = await db
      .from("service_tiers")
      .select("id, service_id")
      .eq("id", tierId)
      .maybeSingle();
  } catch {
    return "failed";
  }
  if (read.error) return "failed";
  const serviceId = (read.data as { service_id?: unknown } | null)?.service_id;
  if (typeof serviceId !== "string") return null;
  const list = await readServiceGiftables(db, serviceId, "es");
  if (list === "failed") return "failed";
  return list.find((gift) => gift.tierId === tierId) ?? null;
}
