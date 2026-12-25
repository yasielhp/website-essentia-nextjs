import type { Gender } from "@/types/person";

/** Contact directory types shared by the dashboard and the contacts actions. */

/**
 * The lifecycle the dashboard shows in its Role column.
 *
 * `member` marks someone entitled to a subscription; the subscription itself
 * is a row in `memberships`. The two are separate on purpose — you are marked a
 * member before a plan is attached, and the plan can lapse without the mark
 * changing.
 */
export type ContactStatus = "lead" | "client" | "member";

export type ContactRow = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  gender: Gender | null;
  status: string | null;
  created_at: string | null;
};

export type ContactDetail = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  gender: Gender | null;
  newsletter_subscribed: boolean | null;
  /** Set when the CONTACT unsubscribed (the link in an email); cleared when they are subscribed again. */
  newsletter_unsubscribed_at: string | null;
  preferred_language: string | null;
  /** Set by the Resend webhook on a hard bounce; cleared by staff. */
  email_bounced_at: string | null;
  /** YYYY-MM-DD, for date-based campaigns. Optional. */
  birthdate: string | null;
  /** When they agreed to booking notices on WhatsApp; see `whatsappConsentState`. */
  whatsapp_opted_in_at: string | null;
  /** When they agreed to news and offers on WhatsApp. */
  whatsapp_marketing_opted_in_at: string | null;
  /** Set by a STOP/BAJA reply; cleared when they agree to either use again. */
  whatsapp_opted_out_at: string | null;
  /** Meta said this number has no WhatsApp; staff or a message from it clear it. */
  whatsapp_unreachable_at: string | null;
};

export type ContactBooking = {
  id: string;
  service_id: string | null;
  /** Stored in English: printed through `serviceNameIn`, in the dashboard's language. */
  service_title: string | null;
  duration: string | null;
  date: string | null;
  time: string | null;
  location: string | null;
  location_address: string | null;
  status: string | null;
  payment_status: string | null;
  payment_mode?: string | null;
  price_eur: number | null;
  amount_paid_eur?: number | null;
  created_by_role: string | null;
  created_at: string | null;
};

export type ContactMembership = {
  id: string;
  plan: string | null;
  status: string | null;
  start_date: string | null;
  created_at: string | null;
};

export type ContactRaceReg = {
  id: string;
  created_at: string | null;
  race_id: string;
  race: {
    title: string | null;
    date: string | null;
    location: string | null;
  } | null;
};

export type ContactEduReg = {
  id: string;
  created_at: string | null;
  session_id: string;
  session: {
    title: string | null;
    date: string | null;
    location: string | null;
  } | null;
};

export type ContactDetailResult =
  | { found: false }
  | {
      found: true;
      contact: ContactDetail;
      bookings: ContactBooking[];
      memberships: ContactMembership[];
      raceRegs: ContactRaceReg[];
      eduRegs: ContactEduReg[];
    };

export type UpdateContactPayload = {
  first_name: string;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  gender: Gender | null;
  preferred_language: string;
  birthdate: string | null;
};

/** The three WhatsApp consent columns of a contact, as stored. */
export type WhatsAppConsentColumnsRow = {
  whatsapp_opted_in_at: string | null;
  whatsapp_marketing_opted_in_at: string | null;
  whatsapp_opted_out_at: string | null;
};

/** What `setWhatsAppConsent` hands back: the columns as they now stand. */
export type WhatsAppConsentResult =
  ({ ok: true } & WhatsAppConsentColumnsRow) | { ok: false; error: string };

/** What a signed-in client sends from the booking form so her contact exists and carries her choice. */
export type OwnWhatsAppConsentInput = {
  firstName: string;
  lastName: string;
  phone: string;
  language: "en" | "es";
  /** The single "news and offers by email and WhatsApp" box. */
  marketing: boolean;
};

/** The columns of a contact that "news and offers" reads and writes, as stored. */
export type MarketingContactRow = {
  email: string | null;
  newsletter_subscribed: boolean | null;
  newsletter_subscribed_at: string | null;
  newsletter_unsubscribed_at: string | null;
  whatsapp_opted_in_at: string | null;
  whatsapp_marketing_opted_in_at: string | null;
  whatsapp_opted_out_at: string | null;
};

/** What `setMarketingConsent` hands back. */
export type MarketingConsentResult =
  | ({
      ok: true;
      /**
       * False when the consent was saved but the email list at the provider
       * could not be updated. A flag only: the provider's own text is never
       * returned.
       */
      emailListSynced: boolean;
    } & MarketingContactRow)
  | { ok: false; error: string };

/** What the new-contact form sends to `createContact`. */
export type CreateContactPayload = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  gender: "female" | "male" | "other" | null;
  language: "en" | "es";
  status: ContactStatus;
  /** YYYY-MM-DD or "". */
  birthdate: string;
  newsletter: boolean;
};

export type CreateContactResult =
  | { ok: true; id: string }
  | { ok: false; error: "exists"; id: string | null }
  | { ok: false; error: "invalid" | "unauthorized" | "failed" };
