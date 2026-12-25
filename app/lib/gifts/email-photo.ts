import { copyKeyFor } from "@/components/sections/gifts/catalog-items";

/**
 * The picture behind the emailed gift card: the treatment's own, the one the
 * buyer saw behind her preview. A copy of it in JPEG, because some mail
 * programs do not draw the WebP the site uses, with the card's petroleum shade
 * already in it, dark on the left where the words go: one file per treatment id
 * (`email-photo.test.ts` holds that none is missing). `/images/gifts/email/`,
 * without the shade, is what the cards sent before 2026-12-26 show: it stays. Null when the name is no
 * treatment of the site's: the card then goes without one.
 *
 * The address is the site's own and not the deployment's: an email is read long
 * after, and a preview deployment's pictures would be gone.
 */
export function giftEmailPhoto(treatmentName: string): string | null {
  const id = copyKeyFor(treatmentName);
  return id
    ? `https://www.essentiawellnessclub.com/images/gifts/email-card/${id}.jpg`
    : null;
}
