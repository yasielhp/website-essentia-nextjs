import { randomInt } from "node:crypto";
import { GIFT_CODE_ALPHABET, GIFT_CODE_LENGTH } from "./rules";

/**
 * A fresh gift code, `ESS-XXXXXXXX`, drawn with the operating system's random
 * source (never `Math.random`: a code is the card's whole secret). SERVER ONLY
 * (`node:crypto`), which is why it is not in `rules.ts`, the browser's side.
 * `draw` is for tests.
 */
export function generateGiftCode(
  draw: (maxExclusive: number) => number = (max) => randomInt(max),
): string {
  let body = "";
  for (let i = 0; i < GIFT_CODE_LENGTH; i++) {
    body += GIFT_CODE_ALPHABET[draw(GIFT_CODE_ALPHABET.length)];
  }
  return `ESS-${body}`;
}
