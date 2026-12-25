"use server";

import { getAdminClient } from "@/lib/insforge-admin";
import { isOutsideCancellationWindow } from "@/lib/bookings/cancellation-window";
import type { CancellableBooking } from "@/types/booking";
import { sendEmail } from "@/emails/send";
import { bookingCancelledEmail } from "@/emails/templates/booking-cancelled";
import { fixedBlocksByKind } from "@/lib/messages/fixed-blocks";
import { emailOffSummary, OFF_REASON } from "@/lib/messages/off-note";
import { renderMessageEmail } from "@/lib/messages/render";
import { notifyStaffOnWhatsApp } from "@/lib/whatsapp/notify";
import { removeBookingFromCalendars } from "@/lib/calendar-propagate";
import { formatLongDate } from "@/lib/format-date";
import { serviceNameIn } from "@/lib/services/service-name";
import { recordBookingEvent } from "@/lib/booking-events/record";
import {
  refundIfCancelledNow,
  settleRefundOnCancel,
} from "@/lib/bookings/refunds";
import { settleBonusOnCancel } from "@/lib/bonuses/settle";
import { settleGiftOnCancel } from "@/lib/gifts/settle";
import { readClientDuration } from "@/lib/session-types/announced-read";

const SELECT =
  "id, service_id, service_title, date, time, duration, status, first_name, last_name, email, staff_id, payment_mode, service_tiers(label)";

type Row = {
  id: string;
  service_id: string | null;
  service_title: string | null;
  date: string | null;
  time: string | null;
  duration: string | null;
  status: string | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  staff_id: string | null;
  payment_mode?: string | null;
  service_tiers: { label: string | null } | null;
};

/**
 * Reads the booking behind a cancellation link.
 *
 * Anonymous by design: the token *is* the credential, which is why it is a
 * random uuid and not the booking id. Only what the page shows comes back —
 * never the email or phone the row also holds.
 */
export async function fetchCancellableBooking(
  token: string,
): Promise<CancellableBooking | null> {
  if (!token) return null;

  const { data } = await getAdminClient()
    .database.from("bookings")
    .select(SELECT)
    .eq("cancel_token", token)
    .limit(1);

  const booking = (data as Row[] | null)?.[0];
  if (!booking) return null;

  const cancellable =
    booking.status !== "cancelled" &&
    isOutsideCancellationWindow(booking.date, booking.time);

  return {
    // Both: the page prints the name in its own language (`serviceNameIn`).
    serviceId: booking.service_id,
    serviceTitle: booking.service_title,
    sessionType: booking.service_tiers?.label ?? null,
    date: booking.date,
    time: booking.time,
    duration: await readClientDuration(
      getAdminClient().database,
      booking.id,
      booking.duration,
    ),
    status: booking.status,
    firstName: booking.first_name,
    cancellable,
    alreadyCancelled: booking.status === "cancelled",
    // The page promises money back only when there is money to give back.
    refundEur: cancellable ? await refundIfCancelledNow(booking.id) : null,
    // And says what happens to a bonus session: back to the bonus in time,
    // lost inside the last 24 hours.
    bonusSession: booking.payment_mode === "bonus",
    // And of a gift card, by the same rule.
    giftSession: booking.payment_mode === "gift",
  };
}

/**
 * Cancels the booking a token points at.
 *
 * The window is checked here and not only in the page: the button can be
 * clicked from a stale tab, and a link from an old email is still a valid
 * token. Staff are notified through the usual path, so the dashboard and the
 * client's inbox tell the same story.
 */
// The token IS the credential: a `gen_random_uuid()` with a unique index,
// handed out only in the confirmation email. `requireRole` here would break
// the feature, because whoever clicks that link has no session by design. The
// booking is resolved *by* the token, the email goes to the address on the
// row, and a replay stops at the `already` branch before anything is written.
// react-doctor-disable-next-line react-doctor/server-auth-actions
export async function cancelBookingByToken(
  token: string,
  locale: "en" | "es" = "es",
): Promise<{
  ok: boolean;
  reason?: "not_found" | "too_late" | "already";
  /** Money paid online that is now owed back to the client, or null. */
  refundEur?: number | null;
  /** The session was drawn from a bonus and went back to it. */
  bonusReturned?: boolean;
  /** The gift card that paid for it works again. */
  giftReturned?: boolean;
}> {
  if (!token) return { ok: false, reason: "not_found" };

  const db = getAdminClient().database;
  const { data } = await db
    .from("bookings")
    .select(SELECT)
    .eq("cancel_token", token)
    .limit(1);

  const booking = (data as Row[] | null)?.[0];
  if (!booking) return { ok: false, reason: "not_found" };
  if (booking.status === "cancelled") return { ok: false, reason: "already" };
  // ONE moment for the window and for the refund: read twice, a click at
  // 24 h 00 min could pass the first and be judged late by the second.
  const now = Date.now();
  // In the Canaries' own time, winter and summer: the server's clock is UTC.
  if (!isOutsideCancellationWindow(booking.date, booking.time, now)) {
    return { ok: false, reason: "too_late" };
  }

  // Conditioned on the booking not being cancelled yet: two tabs clicking at
  // once cancel it once, so the refund, the office's email and the client's
  // are written and sent once.
  const { data: cancelled, error } = await db
    .from("bookings")
    .update({ status: "cancelled" })
    .eq("id", booking.id)
    .neq("status", "cancelled")
    .select("id");

  if (error) return { ok: false, reason: "not_found" };
  if (((cancelled ?? []) as unknown[]).length === 0) {
    return { ok: false, reason: "already" };
  }

  // Recorded as its own entry, separate from the email below: what the centre
  // needs to see first is that the client ended the booking themselves, which
  // is the difference between a no-show and a cancellation nobody read.
  await recordBookingEvent({
    bookingId: booking.id,
    channel: "system",
    event: "cancelled",
    actorRole: "client",
    summary: "Reserva cancelada por el cliente desde el enlace del correo",
  });

  // Inside the window checked above, so money paid online is owed back: the
  // history says so and the office is emailed the amount and the order.
  const refund = await settleRefundOnCancel({
    bookingId: booking.id,
    source: "client_link",
    actorRole: "client",
    date: booking.date,
    time: booking.time,
    now,
  });
  // A session drawn from a bonus: cancelled in time, so it goes back to it.
  const bonus = await settleBonusOnCancel({
    bookingId: booking.id,
    source: "client_link",
    actorRole: "client",
    date: booking.date,
    time: booking.time,
    now,
  });

  const gift = await settleGiftOnCancel({
    bookingId: booking.id,
    actorRole: "client",
    date: booking.date,
    time: booking.time,
    now,
  });

  // The same email staff send when they cancel from the dashboard, so the
  // client gets one acknowledgement whichever side ended the booking. Sent
  // from here rather than through `notifyBooking`, which requires a staff role
  // for this event — and this caller has none by design.
  if (booking.email) {
    // Stored in English: the client reads it in the page's language.
    const service = serviceNameIn(locale, {
      id: booking.service_id,
      title: booking.service_title,
    });
    const subject = `Reserva cancelada — ${service}`;
    const entry = {
      bookingId: booking.id,
      channel: "email" as const,
      event: "cancelled" as const,
      // The subject, because it is the line the client saw in their inbox.
      summary: subject,
      recipient: booking.email,
      actorRole: "client" as const,
    };

    // `sendEmail` throws on an address the provider rejects, and the swallowed
    // catch this replaces left the cancellation looking silent. It is still
    // never allowed to undo a cancellation that already happened.
    // What the client really sees in their inbox, which is the admin's subject
    // when they edited the message.
    let sentSubject = subject;
    try {
      const date = formatLongDate(booking.date, locale);
      const sessionType = booking.service_tiers?.label ?? null;
      const duration = await readClientDuration(
        db,
        booking.id,
        booking.duration,
      );
      // The admin's version of the message, if they edited it; otherwise (or
      // if reading it fails) `legacy` and the email goes out as it always has.
      const custom = await renderMessageEmail({
        key: "booking_cancelled",
        locale,
        vars: {
          first_name: booking.first_name ?? "",
          service,
          session_type: sessionType ?? "",
          date,
          time: booking.time ?? "",
          duration: duration ?? "",
        },
        blocks: () =>
          fixedBlocksByKind("booking_cancelled", {
            locale,
            service,
            sessionType,
            date,
            time: booking.time ?? "",
            duration,
          }),
      });
      if (custom.kind === "skip") {
        // Switched off in the list of Messages: the cancellation stands, the
        // client is not written to, and the history says why.
        await recordBookingEvent({
          ...entry,
          summary: emailOffSummary("booking_cancelled"),
          status: "skipped",
          error: OFF_REASON,
        });
      } else {
        if (custom.kind === "custom") sentSubject = custom.subject;
        const { error: sendError, id } = await sendEmail({
          to: booking.email,
          subject: sentSubject,
          html:
            custom.kind === "custom"
              ? custom.html
              : bookingCancelledEmail({
                  name: booking.first_name ?? "",
                  service,
                  sessionType,
                  date,
                  time: booking.time ?? "",
                  duration,
                  locale,
                }),
        });
        await recordBookingEvent(
          sendError
            ? {
                ...entry,
                summary: sentSubject,
                status: "failed",
                error: sendError.message,
              }
            : // Resend's id, so its webhook can advance this row when the message
              // is delivered, opened or bounces.
              {
                ...entry,
                summary: sentSubject,
                status: "sent",
                providerId: id,
              },
        );
      }
    } catch (err) {
      await recordBookingEvent({
        ...entry,
        summary: sentSubject,
        status: "failed",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Off every calendar that had it. This path never touched them, so a client
  // who cancelled from their own email left the appointment sitting on the
  // professional's phone — the worst version, because nobody at the centre is
  // told and the calendar still says someone is coming.
  await removeBookingFromCalendars(booking.id);

  // The professional is the one left with a hole in the day, and they are not
  // watching the dashboard between clients.
  if (booking.staff_id) {
    await notifyStaffOnWhatsApp({
      bookingId: booking.id,
      staffId: booking.staff_id,
      event: "cancelled",
    });
  }

  return {
    ok: true,
    refundEur: refund.owed ? refund.amountEur : null,
    bonusReturned: bonus.bonus && bonus.returned,
    giftReturned: gift.returned,
  };
}
