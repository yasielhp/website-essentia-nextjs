import {
  AWAITING_PAYMENT_STATUSES,
  DESK_ROLES,
} from "@/lib/bookings/awaiting-payment";
import { sessionStartsAt } from "@/lib/bookings/cancellation-window";
import type { ContactBooking } from "@/types/contact";
import type { ContactPanelLoad } from "./use-contact-panel";

/**
 * Which bookings of the linked contact can be given a PAYMENT LINK from the
 * thread (point 2.5 of the corrections): the ones the team made at the desk
 * «pendiente de pago». PURE, from the contact's own bookings
 * (`fetchContactDetail`) and the clock of the screen.
 *
 * What is judged here is what the screen can see, to offer the choice only
 * when it can work: `pending`, its payment `pending` or `failed`, made by the
 * team (admin, staff or partner: the web form's bookings have their own way to
 * the bank), and a session that has not begun (read on the Canary clock, never
 * by building a date out of the two strings). The SERVER judges again when the
 * link is made (it also asks that the place is the centre and that the session
 * type has a price), and what it refuses comes back as a sentence the team
 * reads.
 *
 * A booking with no hour is left out: the text that goes to the client says
 * «a las 10:00», and there is nothing to put there.
 */

export type PayableBooking = {
  id: string;
  serviceId: string | null;
  /** Stored in English: printed through `serviceNameIn`. */
  serviceTitle: string | null;
  /** `YYYY-MM-DD`. */
  date: string;
  /** `HH:MM`. */
  time: string;
  /** The instant the session starts. */
  startsAt: number;
};

const HOUR = /^\d{1,2}:\d{2}/;

/** The bookings that can be given a payment link, the nearest session first. */
export function payableBookings(
  bookings: readonly ContactBooking[],
  now: number,
): PayableBooking[] {
  const found: PayableBooking[] = [];
  for (const booking of bookings) {
    if (booking.status !== "pending") continue;
    if (
      !(AWAITING_PAYMENT_STATUSES as readonly string[]).includes(
        booking.payment_status ?? "",
      )
    ) {
      continue;
    }
    if (
      !(DESK_ROLES as readonly string[]).includes(booking.created_by_role ?? "")
    ) {
      continue;
    }
    if (!booking.time || !HOUR.test(booking.time)) continue;
    const start = sessionStartsAt(booking.date, booking.time);
    if (!start || start.getTime() <= now) continue;
    found.push({
      id: booking.id,
      serviceId: booking.service_id,
      serviceTitle: booking.service_title,
      date: (booking.date ?? "").slice(0, 10),
      time: booking.time.slice(0, 5),
      startsAt: start.getTime(),
    });
  }
  return found.sort(
    (a, b) => a.startsAt - b.startsAt || a.id.localeCompare(b.id),
  );
}

/** The ones whose session has still not begun at `now` (the list was read a while ago). */
export function stillAhead(
  bookings: readonly PayableBooking[],
  now: number,
): PayableBooking[] {
  return bookings.filter((booking) => booking.startsAt > now);
}

/**
 * What the thread offers, given how the contact panel's read stands: nothing
 * while it loads, when it failed, or when the conversation has no linked
 * contact (then there is no read at all).
 */
export function payableOf(
  load: ContactPanelLoad,
  now: number,
): PayableBooking[] {
  return load.status === "ready" ? stillAhead(load.panel.payable, now) : [];
}
