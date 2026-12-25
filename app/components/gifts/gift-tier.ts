import type { GiftTreatment } from "@/lib/gifts/catalog";
import { sameTreatment } from "@/lib/treatments/match";

/**
 * Which session type a treatment page's gift button opens.
 *
 * `giftableTreatments` names each treatment in the page's language and carries
 * no treatment id, while a treatment page knows its title in the site's data
 * (and, where it has read it, the title of its card in the page's language).
 * The two meet by name, the way every price and booking link of the site does
 * (`sameTreatment`, which also knows a treatment's old names).
 *
 * Only an UNAMBIGUOUS match is used: one session type of that service. A
 * treatment sold in two lengths has two, and the button then opens the page
 * without a preselection rather than with the wrong one. Pure.
 */

type Giftable = Pick<GiftTreatment, "tierId" | "serviceId" | "name" | "group">;

export type GiftTarget = {
  tierId: string;
  /** The treatment is an experience (its button says so). */
  experience: boolean;
};

/**
 * Every name a treatment of the site's data answers to: its title and the
 * labels its session type has carried (`tierLabels`), which is how it is found
 * (`sameTreatment`). What a treatment page hands to `giftTargetFor`.
 */
export function treatmentNames(treatment: {
  title: string;
  tierLabels?: string[];
}): string[] {
  return [treatment.title, ...(treatment.tierLabels ?? [])];
}

/** The session types of a treatment that can be given: none, one or several. */
export function giftMatches<T extends Giftable>(
  giftable: readonly T[],
  serviceId: string,
  titles: readonly string[],
): T[] {
  return giftable.filter(
    (entry) =>
      entry.serviceId === serviceId &&
      titles.some((title) => sameTreatment(entry.name, title)),
  );
}

export function giftTargetFor(
  giftable: readonly Giftable[],
  serviceId: string,
  titles: readonly string[],
): GiftTarget | null {
  const matches = giftMatches(giftable, serviceId, titles);
  const [only] = matches;
  if (!only) return null;
  return matches.every((entry) => entry.tierId === only.tierId)
    ? { tierId: only.tierId, experience: only.group === "experience" }
    : null;
}
