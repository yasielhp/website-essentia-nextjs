import { IconInstagram } from "@/components/ui/icons";
/**
 * Reception hours, in 24-hour time. Kept next to the rest of the contact
 * details so the page copy and the `openingHoursSpecification` in the
 * site layout's schema.org graph cannot drift apart.
 */
export const OPENING_HOURS = { opens: "08:00", closes: "17:00" };

/**
 * The centre's WhatsApp number (+34 711 51 00 31, the line the inbox answers
 * on), as digits only: the country code first, no `+`, no spaces, which is the
 * form `https://wa.me/<digits>` takes. It is NOT in `contact`, which several
 * places walk to publish the centre's details (the telephone is the other
 * line). The ONE place it is written: every link to it is built from it by
 * `whatsappLink` (`app/lib/whatsapp-link.ts`).
 */
export const WHATSAPP_NUMBER = "34711510031";

export const contact = {
  address: "Rambla de Santa Cruz, 83, 38004 Santa Cruz de Tenerife",
  /** Google Maps search for `address`; swap for the short share link once the listing exists. */
  mapsUrl:
    "https://www.google.com/maps/search/?api=1&query=Rambla+de+Santa+Cruz+83%2C+38004+Santa+Cruz+de+Tenerife",
  phone: "+34 634 09 12 95",
  email: "info@essentiawellnessclub.com",
  domain: "www.essentiawellnessclub.com",
  /**
   * The centre's own profiles: the footer, the contact page, the schema.org
   * `sameAs` and the files for assistants all list these. There is no Facebook
   * page of the centre's (`facebook.com/essentia` is somebody else's).
   */
  socialMedia: [
    {
      name: "Instagram",
      url: "https://www.instagram.com/essentiamassage",
      icon: IconInstagram,
    },
  ],
};
