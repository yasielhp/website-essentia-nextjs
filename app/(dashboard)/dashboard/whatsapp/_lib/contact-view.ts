import { sessionStartsAt } from "@/lib/bookings/cancellation-window";
import {
  marketingRowState,
  whatsappConsentState,
  type MarketingRowState,
} from "@/lib/whatsapp/consent";
import type { ContactBooking, ContactDetail } from "@/types/contact";

/**
 * What the contact panel of the thread says of the person: her consents and
 * her next session. PURE, from the contact's own record
 * (`fetchContactDetail`, the action the contact's page uses) and the clock of
 * the screen.
 */

export type AppointmentConsent = "on" | "off" | "blocked";

export type ContactConsents = {
  /** Booking notices (confirmation and reminders): transactional. */
  appointments: AppointmentConsent;
  /** News and offers, by email and WhatsApp together. */
  marketing: MarketingRowState;
  /** The date of her STOP/BAJA, or null; it blocks both uses. */
  stoppedAt: string | null;
};

type ConsentSource = Pick<
  ContactDetail,
  | "whatsapp_opted_in_at"
  | "whatsapp_marketing_opted_in_at"
  | "whatsapp_opted_out_at"
  | "newsletter_subscribed"
  | "newsletter_unsubscribed_at"
>;

export function consentsOf(contact: ConsentSource): ContactConsents {
  const whatsapp = whatsappConsentState(contact);
  return {
    appointments: whatsapp.optedOut
      ? "blocked"
      : whatsapp.appointments === "accepted"
        ? "on"
        : "off",
    marketing: marketingRowState(contact),
    stoppedAt: contact.whatsapp_opted_out_at ?? null,
  };
}

export type NextBooking = {
  id: string;
  /** `YYYY-MM-DD`. */
  date: string;
  /** `HH:MM`, or null when the booking has no hour. */
  time: string | null;
  serviceId: string | null;
  serviceTitle: string | null;
  /** The instant it starts. */
  startsAt: number;
};

/**
 * The booking of hers that comes next: `confirmed` or `paid` (the ones that
 * stand; a draft, a cancelled booking and one still waiting for the bank are
 * nobody's appointment), starting now or later, the earliest. Read on the
 * Canary clock (`sessionStartsAt`), never by building a date out of the two
 * strings.
 */
export function nextBooking(
  bookings: readonly ContactBooking[],
  now: number,
): NextBooking | null {
  let best: NextBooking | null = null;
  for (const booking of bookings) {
    if (booking.status !== "confirmed" && booking.status !== "paid") continue;
    const start = sessionStartsAt(booking.date, booking.time);
    if (!start || start.getTime() < now) continue;
    if (best && best.startsAt <= start.getTime()) continue;
    best = {
      id: booking.id,
      date: (booking.date ?? "").slice(0, 10),
      time:
        booking.time && /^\d{1,2}:\d{2}/.test(booking.time)
          ? booking.time.slice(0, 5)
          : null,
      serviceId: booking.service_id,
      serviceTitle: booking.service_title,
      startsAt: start.getTime(),
    };
  }
  return best;
}
