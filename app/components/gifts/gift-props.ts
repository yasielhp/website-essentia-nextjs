import type { GiftChoice } from "@/components/sections/gifts/gift-links";

/**
 * What a treatment page hands its view so the gift button can be drawn. Plain
 * values, browser-safe: the page decides on the SERVER (`giftButtonProps`),
 * because the switch reads an environment variable the browser does not have,
 * and the view only draws what it is given.
 */
export type GiftButtonProps = {
  giftsShown: boolean;
  /** What to preselect, when exactly one session type is this treatment's. */
  choice?: GiftChoice;
  /** The treatment is an experience: «Regalar experiencia». */
  experience?: boolean;
};

/** Draws no button, and asks for no words. */
export const NO_GIFT_BUTTON: GiftButtonProps = { giftsShown: false };
