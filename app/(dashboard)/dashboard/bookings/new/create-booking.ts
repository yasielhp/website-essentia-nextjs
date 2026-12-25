import { z } from "zod";
import { getAccessToken } from "@/lib/client-session";
import { getSessionUser } from "@/actions/auth";
import { createDeskBooking, linkDeskContact } from "@/actions/desk-booking";
import {
  recordBookingCreated,
  recordBookingPaymentNote,
} from "@/actions/booking-draft";
import { assignBookingBonus } from "@/actions/bonuses";
import { notifyBooking } from "@/actions/booking-notifications";
import { notifyStaffWhatsApp } from "@/actions/staff-whatsapp";
import { pushBookingToCalendarsAction } from "@/actions/calendar-propagate";
import { toStoredGender } from "@/constants/gender";
import { localDateStr } from "@/utils/format";
import { amountPaidOf } from "../_shared/payment-fields";
import {
  payLinkOutcome,
  type PayLinkOutcome,
} from "../_shared/payment-link-reply";
import type { FormState, Service, Tier } from "./form-state";
import { payLinkAvailable } from "./pay-link";

/**
 * Taking a booking at the desk: the checks, the write, and telling everyone.
 *
 * The screen used to hold all of it in one `handleSubmit` of two hundred and
 * eighty lines. None of it is about drawing a form, and several steps carry
 * hard-won rules — the contact link, the session check, the client's own
 * language on the email — that are easier to keep when they are not buried in
 * markup. The edit screen has its own twin of this in `save-booking`.
 */

/** The booking as the form has it, with the service and session type it names. */
export type NewBookingDraft = FormState & {
  /** The bonus this booking draws a session from, when the desk accepted one. */
  bonusId: string | null;
  service: Service | null;
  tier: Tier | null;
  /** The role of whoever is filling it in; a partner's bookings are theirs. */
  role: string | null;
};

/** Every refusal this form can give, already in the reader's language. */
export type ValidationMessages = {
  serviceRequired: string;
  clientRequired: string;
  firstNameRequired: string;
  emailRequired: string;
  emailInvalid: string;
  reservationRequired: string;
  languageRequired: string;
  paymentStatusRequired: string;
};

/** The first thing wrong with the draft, or null when nothing is. */
export function validateNewBooking(
  draft: NewBookingDraft,
  messages: ValidationMessages,
): string | null {
  if (!draft.serviceId) return messages.serviceRequired;
  // Nobody picked yet: the step shows only the search.
  if (!draft.contact && !draft.newClient) return messages.clientRequired;
  if (!draft.firstName.trim()) return messages.firstNameRequired;
  if (!draft.email.trim()) return messages.emailRequired;
  /**
   * The address was only checked for being non-empty, so `oliverthomp.co.uk`
   * — no @ — was accepted, saved, and could never be matched to a contact.
   * Same rule the public booking form uses.
   */
  if (!z.email().safeParse(draft.email.trim()).success)
    return messages.emailInvalid;
  if (
    (draft.location === "habitacion" || draft.location === "centro") &&
    !draft.reservationNumber.trim()
  )
    return messages.reservationRequired;
  // The two selects that start empty, asked for only while they are on screen:
  // both appear once there is a session type, a professional, a day and an hour.
  const lateSteps = Boolean(
    draft.tierId && draft.staffId && draft.selectedDate && draft.selectedTime,
  );
  if (lateSteps && draft.newClient && !draft.language)
    return messages.languageRequired;
  // A bonus or a payment link takes the payment section off the screen.
  if (lateSteps && !draft.bonusId && !draft.payLink && !draft.payment.status)
    return messages.paymentStatusRequired;
  return null;
}

function dateOf(draft: NewBookingDraft): string | null {
  return draft.selectedDate ? localDateStr(draft.selectedDate) : null;
}

function durationOf(draft: NewBookingDraft): string | null {
  return draft.tier?.duration_minutes != null
    ? `${draft.tier.duration_minutes} min`
    : null;
}

function clientNameOf(draft: NewBookingDraft): string {
  return [draft.firstName.trim(), draft.lastName.trim()]
    .filter(Boolean)
    .join(" ");
}

/** The address as the row stores it: JSON whose shape depends on the place. */
function addressOf(draft: NewBookingDraft): string | null {
  if (draft.location === "habitacion" || draft.location === "centro")
    return JSON.stringify({
      roomNumber: draft.roomNumber,
      reservationNumber: draft.reservationNumber,
    });
  if (draft.location === "domicilio") return JSON.stringify(draft.address);
  return null;
}

/**
 * Links the client's contact record, or says why it could not.
 *
 * Bookings created here never set `contact_id`, which is why 81 of 100 rows had
 * none and a client's history looked empty on their own page. `upsert_contact`
 * creates the contact or returns the existing one, exactly as the public
 * booking flow does. It runs on the server (`linkDeskContact`, the team only):
 * the browser's key can no longer call it.
 *
 * A booking is worth more than its contact link, so a failure does not stop the
 * write — but it is said out loud. Swallowing it is how every dashboard booking
 * came to be saved with no contact at all.
 */
async function linkContact(
  draft: NewBookingDraft,
): Promise<{ id: string | null; failed: boolean }> {
  const email = draft.email.trim();
  if (!email) return { id: null, failed: false };

  const result = await linkDeskContact(getAccessToken(), {
    email,
    firstName: draft.firstName.trim(),
    lastName: draft.lastName.trim(),
    phone: draft.phone.trim() || null,
    language: draft.language === "en" ? "en" : "es",
    gender: toStoredGender(draft.gender),
    // `null`, not `false`: a switch left off must not undo an earlier yes.
    // The server gives neither over a STOP or an unsubscribe.
    marketing: draft.marketing ? true : null,
    appointmentNotices: draft.appointmentNotices ? true : null,
  }).catch(() => ({ ok: false as const, error: "failed" as const }));

  if (!result.ok) {
    console.error(
      "[booking] the contact could not be saved; the booking will have no contact:",
      result.error,
    );
    return { id: null, failed: true };
  }
  return { id: result.contactId, failed: false };
}

export type CreateResult =
  | {
      ok: true;
      bookingId: string;
      /** The booking exists but the bonus could not be applied to it. */
      bonusFailed: boolean;
      /** The booking exists but its contact record could not be saved. */
      contactFailed?: true;
      /**
       * Payment link mode only: the link, or why there is none (the booking
       * stands either way). Null for every other booking.
       */
      payLink: PayLinkOutcome | null;
    }
  | { ok: false; error: string };

/**
 * Writes the booking, through the server.
 *
 * It used to be inserted from here, the browser, as the signed-in member of
 * the team, through an INSERT policy that let anybody with the public key
 * write a booking with any status, price or payment. The server action takes
 * what the desk chose and decides the rest (the price from the session type,
 * the status, who created it, a partner's own bookings): see
 * `app/lib/bookings/desk-create.ts`.
 */
export async function createBooking(
  draft: NewBookingDraft,
  messages: {
    sessionExpired: string;
    createFailed: string;
    slotTaken: string;
    payLinkUnavailable: string;
  },
): Promise<CreateResult> {
  // The server refuses a link booking that is not for the centre, with a
  // session type, a day and an hour and nothing taken at the counter; ask the
  // same before anything is written, so it is never made as a CONFIRMED
  // booking by mistake and the desk is told what is wrong.
  if (draft.payLink && !payLinkAvailable(draft)) {
    return { ok: false, error: messages.payLinkUnavailable };
  }
  // Before anything is written, the contact included: an expired session would
  // leave a contact behind and then be refused by the server. Asked on the
  // server, which holds the cookie (the browser client never has a user).
  const { user: sessionUser } = await getSessionUser();
  if (!sessionUser) return { ok: false, error: messages.sessionExpired };

  const contact = await linkContact(draft);
  // A booking on a bonus takes no money at the counter, and neither does one
  // the client will pay by link.
  const paidEur =
    draft.bonusId || draft.payLink ? 0 : amountPaidOf(draft.payment);

  // A bonus or a link takes the payment section off the screen.
  const free =
    !draft.bonusId && !draft.payLink && draft.payment.status === "free";

  const result = await createDeskBooking(getAccessToken(), {
    serviceId: draft.serviceId,
    tierId: draft.tierId || null,
    staffId: draft.staffId || null,
    date: dateOf(draft),
    time: draft.selectedTime || null,
    location: draft.location || null,
    locationAddress: addressOf(draft),
    notes: draft.notes.trim() || null,
    firstName: draft.firstName.trim(),
    lastName: draft.lastName.trim(),
    email: draft.email.trim(),
    phone: draft.phone.trim() || null,
    contactId: contact.id,
    // Pending and unpaid, and the server answers with the link.
    ...(draft.payLink ? { payLink: true } : {}),
    payment: free
      ? { status: "paid", amountPaidEur: 0, method: "free" }
      : {
          status:
            paidEur > 0 && draft.payment.status === "deposit_paid"
              ? "deposit_paid"
              : paidEur > 0
                ? "paid"
                : "pending",
          amountPaidEur: paidEur,
          method: draft.payLink ? null : draft.payment.method || null,
        },
  });

  if (!result.ok) {
    return {
      ok: false,
      error:
        result.error === "session"
          ? messages.sessionExpired
          : result.error === "slot_taken"
            ? messages.slotTaken
            : messages.createFailed,
    };
  }
  const { bookingId } = result;

  // Here rather than in `announceNewBooking`, which also runs for the calendar
  // and the notifications: the history opens with the booking existing, and an
  // entry for a row the insert refused would be worse than no entry at all.
  await recordBookingCreated(getAccessToken(), bookingId);
  if (paidEur > 0 || free) {
    await recordBookingPaymentNote(
      getAccessToken(),
      bookingId,
      free ? "free" : draft.payment.method,
    );
  }

  // Applied after the insert, by the action that checks the bonus is this
  // client's, for this session type, unexpired and with a session left. If it
  // refuses, the booking stands unpaid and the desk can retry from its page.
  let bonusFailed = false;
  if (draft.bonusId) {
    const assigned = await assignBookingBonus(getAccessToken(), {
      bookingId,
      bonusId: draft.bonusId,
    });
    bonusFailed = assigned.error !== null;
  }

  return {
    ok: true,
    bookingId,
    bonusFailed,
    ...(contact.failed ? { contactFailed: true as const } : {}),
    payLink: draft.payLink ? payLinkOutcome(result.payLink) : null,
  };
}

/**
 * Puts the new booking on every calendar that should hold it.
 *
 * This used to build its own event and post it to the service's calendar, and
 * only that one — so a booking taken at the desk never reached the
 * professional's phone or the administrator's mirror until the hourly job ran,
 * and once services stopped holding calendars of their own it reached nothing
 * at all. The event is now built where every other calendar entry is built,
 * from the row rather than from the form.
 */
async function writeCalendarEvent(bookingId: string): Promise<void> {
  try {
    await pushBookingToCalendarsAction(getAccessToken(), bookingId);
  } catch {
    // fail-open: calendar error must not block navigation
  }
}

/**
 * Everything that happens once the booking exists: the client's email, the
 * professional's WhatsApp, and the calendar entry. Answers false when the
 * client was to be told and could not be.
 */
export async function announceNewBooking(
  bookingId: string,
  draft: NewBookingDraft,
): Promise<boolean> {
  // A booking waiting for the client's payment is not confirmed: she gets no
  // «confirmed» email, the professional no WhatsApp and the calendars nothing
  // until she pays (the payment webhook sends all of it).
  if (draft.payLink) return true;
  const dateStr = dateOf(draft);
  let clientTold = true;

  if (draft.email.trim() && dateStr) {
    try {
      const sent = await notifyBooking(getAccessToken(), {
        bookingId,
        event: "confirmed",
        clientName: clientNameOf(draft),
        clientEmail: draft.email.trim(),
        clientPhone: draft.phone.trim() || null,
        service: draft.service?.title ?? draft.serviceId,
        serviceId: draft.serviceId,
        sessionType: draft.tier?.label ?? null,
        date: dateStr,
        time: draft.selectedTime || "",
        duration: durationOf(draft),
        // The client's language, not the language of whoever is at the desk.
        locale: draft.language === "en" ? "en" : "es",
      });
      clientTold = sent?.ok !== false;
    } catch {
      // The booking is already saved; the screen says she was not told.
      clientTold = false;
    }
  }

  // The professional gets it on WhatsApp too: whoever took this booking at the
  // desk is not going to walk down the corridor to say so.
  if (draft.staffId) {
    await notifyStaffWhatsApp(getAccessToken(), {
      bookingId,
      staffId: draft.staffId,
      event: "assigned",
    });
  }

  await writeCalendarEvent(bookingId);
  return clientTold;
}
