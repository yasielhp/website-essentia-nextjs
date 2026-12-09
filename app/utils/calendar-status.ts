import type { CSSProperties } from "react";
import type { CalendarEvent } from "@/types/calendar";
import {
  DESK_ROLES,
  isAwaitingBankPayment,
  type PaymentWaitFields,
} from "@/lib/bookings/awaiting-payment";

/**
 * Which bookings are appointments, for the dashboard calendar, and how the one
 * that is not done yet looks. Pure.
 *
 * A DRAFT is a public form abandoned before the deposit (some for weeks): it
 * holds no appointment. A CANCELLED booking is no appointment either. Neither is
 * asked for or drawn. Nor is a web booking WAITING FOR THE BANK (`pending`,
 * nothing paid, paid online: `isAwaitingBankPayment`, owner's decision of
 * 2026-12-06): until the money arrives it is only a hold on the hour, and the
 * cron releases it after half an hour if it never does. It still holds that
 * hour in the database, so availability is not changed by this. Every other
 * status is a booking that stands: `pending` for any other reason (an old
 * booking waiting for the team, a payment that landed on an hour another
 * booking took) is drawn apart so it is not read as a done one; `confirmed`,
 * `paid` and `completed` are drawn as always. The payment MODE alone is not
 * the status: a confirmed booking the client pays at the centre is confirmed.
 *
 * A booking the TEAM made «pendiente de pago» (point 2.5 of the corrections,
 * `created_by_role` admin, staff or partner) is the exception to the web rule:
 * it holds the hour for up to 24 hours by the team's own doing, so it is drawn,
 * striped like any pending one, even once its client has opened the bank (when
 * its payment mode turns to `full`). The team must see an hour it cannot offer.
 */
export const HIDDEN_BOOKING_STATUSES = ["draft", "cancelled"] as const;

/** Whether a booking with this status is drawn. A missing status is: nothing is lost over a missing word. */
export function isDrawnBooking(status: string | null | undefined): boolean {
  return !(HIDDEN_BOOKING_STATUSES as readonly string[]).includes(status ?? "");
}

/**
 * Whether the calendar draws this booking: its status is one that is drawn,
 * and it is not a web booking waiting for the bank (one made at the desk is
 * drawn whatever it waits for).
 */
export function isCalendarBooking(
  booking: PaymentWaitFields & { created_by_role?: string | null },
): boolean {
  const madeAtTheDesk = (DESK_ROLES as readonly string[]).includes(
    booking.created_by_role ?? "",
  );
  return (
    isDrawnBooking(booking.status) &&
    (madeAtTheDesk || !isAwaitingBankPayment(booking))
  );
}

/** A booking that waits for payment or for the team. */
export function isPendingEvent(event: CalendarEvent): boolean {
  return event.type === "booking" && event.status === "pending";
}

/**
 * The colours of an event's block. The tint of its colour, as always; a pending
 * booking keeps the colour and gets a dashed outline and diagonal stripes in
 * it. The outline is drawn inside the box, so the block does not change size.
 */
export function eventStyle(event: CalendarEvent): CSSProperties {
  if (!isPendingEvent(event)) {
    return { backgroundColor: event.color + "22", color: event.color };
  }
  return {
    backgroundColor: event.color + "0d",
    backgroundImage: `repeating-linear-gradient(135deg, ${event.color}26 0 5px, transparent 5px 10px)`,
    color: event.color,
    outline: `1px dashed ${event.color}`,
    outlineOffset: "-1px",
  };
}
