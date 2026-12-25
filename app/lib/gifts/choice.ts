import { z } from "zod";

/**
 * What an administrator decides about the gifts (the owner's, 2026-12-25),
 * kept in one row, `app_settings.gifts`:
 *
 *  - GIFTABLE: which session types can be given, a switch each
 *    («Tarjeta regalo», in the session type's window in Settings). Only what was
 *    decided is in it: a session type that is not there (a new one) follows
 *    its service's rule (`GIFT_SERVICES` in `catalog.ts`: the facials and the
 *    body treatments are given, the IV protocols are not).
 *  - FEATURED: which treatments the home page's band shows, one place per
 *    card, or null for «automatic» (the page picks one that can be given).
 *
 * Neither makes anything sellable by itself: a session type switched off in
 * Settings is not given whatever its switch here says.
 *
 * Pure and browser-safe: the dashboard's form and the server share it.
 */

/** How many cards the home page's band has. */
export const HOME_GIFTS_LIMIT = 3;

/** More session types than the centre could have: a bound, not a rule. */
const MOST_SWITCHES = 500;

export const giftChoiceSchema = z.strictObject({
  giftable: z
    .record(z.guid(), z.boolean())
    .refine((given) => Object.keys(given).length <= MOST_SWITCHES),
  featured: z
    .array(z.guid().nullable())
    .length(HOME_GIFTS_LIMIT)
    // The same treatment twice would be two equal cards side by side.
    .refine((ids) => {
      const chosen = ids.filter((id) => id !== null);
      return new Set(chosen).size === chosen.length;
    }),
});

export type GiftChoice = z.output<typeof giftChoiceSchema>;

/** What the home page's card in Settings sends: the places, and no switch. */
export const homeGiftsSchema = z.strictObject({
  featured: giftChoiceSchema.shape.featured,
});

/** Nobody has decided anything: every service's rule, every card automatic. */
export const GIFT_CHOICE_DEFAULT: GiftChoice = {
  giftable: {},
  featured: Array.from({ length: HOME_GIFTS_LIMIT }, () => null),
};

/** Dropped when the choice is saved, so the home page is rebuilt at once. */
export const GIFT_CHOICE_CACHE_TAG = "gifts-choice";
