import { getAdminClient } from "@/lib/insforge-admin";
import type { GiftChoice } from "@/lib/gifts/choice";
import { eurosToCents } from "@/lib/gifts/rules";
import { readServiceState } from "@/lib/services/read-state";
import { isShown } from "@/lib/services/state";
import { readGiftChoiceSetting } from "@/lib/settings/app-settings";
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
 * GIFTABLE means all of: an administrator has not switched it off for gifts
 * (`choice.ts`, «Tarjeta regalo» in the session type's window in Settings); the
 * session type is on the website («Se ve en la web»), and its service too; and
 * its treatment is not hidden (the rule of the treatment pages: its session
 * types are all switched off, `hiddenTreatmentIds`). Whether clients can BOOK
 * it from the website does not matter: a card is redeemed by the team. The
 * price is the session type's, the centre's price falling back to the web one
 * (the booking form list's rule), in whole cents: no online discount, no
 * coupon, no bonus on gifts. The IV protocols
 * (a medical service that starts from an assessment) are not given unless an
 * administrator switches them on, one by one (owner's decision, 2026-12-25).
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
  group: "facial" | "body" | "experience" | "iv";
};

/** One session type as the dashboard's switches show it. */
export type GiftOption = Pick<GiftTreatment, "tierId" | "name" | "group"> & {
  minutes: number | null;
  priceCents: number | null;
  /** Its switch: it can be given, as far as the gifts' own choice goes. */
  given: boolean;
  /**
   * Why it cannot be given whatever its switch says: its session type or its
   * whole service is off in Settings, or it has no price or no length there.
   */
  blocked: "session_off" | "service_off" | "incomplete" | null;
};

type GiftService = {
  family: TreatmentFamily;
  group: GiftTreatment["group"];
  /** Whether a session type nobody has decided about is given. */
  byDefault: boolean;
};

/** The services whose treatments can be given as gifts. */
const GIFT_SERVICES: Partial<Record<string, GiftService>> = {
  "facial-therapies": {
    family: "facial-therapies",
    group: "facial",
    byDefault: true,
  },
  "manual-therapies": {
    family: "manual-therapies",
    group: "body",
    byDefault: true,
  },
  "intravenous-therapy": {
    family: "intravenous-therapy",
    group: "iv",
    byDefault: false,
  },
};

export const GIFT_SERVICE_IDS: readonly string[] = Object.keys(GIFT_SERVICES);

/**
 * The group a treatment is filed under. The «Essentia Signature» experience
 * is a group of its own; everything else follows its service (a facial is a
 * facial, a manual therapy is a body treatment, an IV protocol is a drip). `null` for a service whose
 * treatments are not given.
 */
export function giftGroupOf(
  serviceId: string,
  label: string,
): GiftTreatment["group"] | null {
  const service = GIFT_SERVICES[serviceId];
  if (!service) return null;
  // «Essentia IV Signature» is a drip, not the experience.
  if (service.group === "iv") return "iv";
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

type Entry = { option: GiftOption; gift: GiftTreatment | null };

/**
 * Every session type of ONE service, with its switch and what stops it, or
 * `"failed"` when the database did not answer. What is sold and what the
 * dashboard's switches show both come from here, so they cannot disagree.
 */
async function readServiceEntries(
  db: Db,
  serviceId: string,
  sortLocale: string,
  choice: GiftChoice,
): Promise<Entry[] | "failed"> {
  const service = GIFT_SERVICES[serviceId];
  if (!service) return [];
  const state = await readServiceState(db, serviceId);
  if (state === "failed") return "failed";
  const shown = state !== null && isShown(state);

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

  const entries: Entry[] = [];
  for (const row of rows) {
    const name = typeof row.label === "string" ? row.label.trim() : "";
    const group = giftGroupOf(row.service_id, name);
    if (!name || !group) continue;
    const treatment = treatmentForTier(TREATMENTS_OF[service.family], name);
    const off =
      row.active !== true ||
      (treatment !== null && hidden.includes(treatment.id));
    // As it would be if it were on: the switches show its length and price.
    const whole = toGiftTreatment({ ...row, active: true });
    const option: GiftOption = {
      tierId: row.id,
      name,
      group,
      minutes: whole?.minutes ?? null,
      priceCents: whole?.priceCents ?? null,
      given: choice.giftable[row.id] ?? service.byDefault,
      blocked: !shown
        ? "service_off"
        : off
          ? "session_off"
          : whole === null
            ? "incomplete"
            : null,
    };
    entries.push({
      option,
      gift: option.given && option.blocked === null ? whole : null,
    });
  }
  // The rows came ordered by `sort_order`; the position in them is that order,
  // and a name breaks a tie in the reader's own alphabet.
  const position = new Map(rows.map((row, index) => [row.id, index]));
  return entries.sort(
    ({ option: a }, { option: b }) =>
      position.get(a.tierId)! - position.get(b.tierId)! ||
      a.name.localeCompare(b.name, sortLocale),
  );
}

/** The entries of every service, or null when ANY of them could not be read. */
async function readEntries(
  db: Db,
  sortLocale: string,
  choice: GiftChoice,
): Promise<Entry[] | null> {
  const lists = await Promise.all(
    GIFT_SERVICE_IDS.map((id) =>
      readServiceEntries(db, id, sortLocale, choice),
    ),
  );
  if (lists.some((list) => list === "failed")) return null;
  return (lists as Entry[][]).flat();
}

const giftsOf = (entries: readonly Entry[]): GiftTreatment[] =>
  entries.flatMap(({ gift }) => (gift ? [gift] : []));

/**
 * Every giftable treatment, the database handed in so a test runs without
 * one. `null` when ANY service, or the choice of what is given, could not be
 * read: the caller decides (the page shows none, the checkout refuses), and a
 * half answer is never given.
 */
export async function readGiftables(
  db: Db,
  locale: "es" | "en",
): Promise<GiftTreatment[] | null> {
  const choice = await readGiftChoiceSetting(db);
  if (choice === null) return null;
  const entries = await readEntries(db, locale, choice);
  return entries && giftsOf(entries);
}

/** Every session type with its switch, for the dashboard. `null` as above. */
export async function readGiftOptions(
  db: Db,
  choice: GiftChoice,
): Promise<GiftOption[] | null> {
  const entries = await readEntries(db, "es", choice);
  return entries && entries.map(({ option }) => option);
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
 * type, off, switched off for gifts, its service off the site, its treatment
 * hidden, not a gift service). The checkout asks this, so the price it charges is this one.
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
  if (!GIFT_SERVICES[serviceId]) return null;
  const choice = await readGiftChoiceSetting(db);
  if (choice === null) return "failed";
  const entries = await readServiceEntries(db, serviceId, "es", choice);
  if (entries === "failed") return "failed";
  return giftsOf(entries).find((gift) => gift.tierId === tierId) ?? null;
}
