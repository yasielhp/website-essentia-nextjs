import { getAdminClient } from "@/lib/insforge-admin";
import { writeContact } from "@/lib/contacts/write-contact";
import { pushBookingToCalendars } from "@/lib/calendar-sync";
import { contactLocale } from "@/lib/contacts/contact-locale";
import { serviceNameIn } from "@/lib/services/service-name";
import {
  recordBookingEvent,
  recordBookingEvents,
} from "@/lib/booking-events/record";
import type { BookingEventInput } from "@/lib/booking-events/types";
import { sendEmail } from "@/emails/send";
import { bookingConfirmationEmail } from "@/emails/templates/booking-confirmation";
import { fixedBlocksByKind } from "@/lib/messages/fixed-blocks";
import { emailOffSummary, OFF_REASON } from "@/lib/messages/off-note";
import { renderMessageEmail } from "@/lib/messages/render";
import { formatLongDate, formatPrice } from "@/utils/format";
import { notifyStaffOnWhatsApp } from "@/lib/whatsapp/notify";
import { notifyStaffOfPaidBooking } from "@/lib/bookings/notify-staff-paid";
import { pendingConsentUrl } from "@/lib/consent/server";
import {
  amountOverpaid,
  amountOwed,
  paymentStatusAfter,
} from "@/lib/payments/amounts";
import { notifyClientOnWhatsApp } from "@/lib/whatsapp/notify-client";
import { judgeArrival } from "@/lib/payments/duplicate-payment";
import {
  overpaidEvents,
  recordDuplicatePayment,
  recordSlotTakenPayment,
  tellOfficeOfOverpayment,
} from "@/lib/bookings/refunds";
import { hasOverpaidDebt } from "@/lib/bookings/refund-rules";
import type { PaymentEntry } from "@/lib/bookings/refund-rules";
import { isSlotTaken } from "@/lib/bookings/slot-taken";
import { DESK_ROLES } from "@/lib/bookings/awaiting-payment";
import { checkoutChargeOf } from "@/lib/bookings/payment-link";
import { readClientDuration } from "@/lib/session-types/announced-read";

/**
 * Records money received through Redsys and notifies the client.
 *
 * `amountCents` is `Ds_Amount` from the notification: what the bank really
 * charged. Since 2026-11-24 that is the whole price (there is no deposit for a
 * new booking); a booking made with a deposit before then may still receive
 * part of its price here. A booking is `paid` only once the money covers it.
 *
 * This deliberately lives in `services/` and NOT in `actions/`: it used to be a
 * `"use server"` export, which made it a public HTTP endpoint that anyone could
 * call to mark an arbitrary booking as paid. It is only ever invoked
 * server-to-server from the Redsys webhook, after signature verification.
 */
export async function handleBookingPaid(
  bookingId: string,
  amountCents: number,
  /**
   * The Redsys order the notification is for. It may be an EARLIER checkout
   * than the one `stripe_session_id` holds (a second tab); without it, that
   * column is read, as before.
   */
  notifiedOrderId?: string,
): Promise<void> {
  const adminClient = getAdminClient();

  const { data: booking } = await adminClient.database
    .from("bookings")
    .select(
      // The order number is for the history entry below: this function is
      // handed an id and an amount, and the row knows which Redsys order paid
      // it. That column is still called `stripe_session_id` for historical
      // reasons.
      "first_name, last_name, email, service_id, service_title, date, time, duration, price_eur, amount_paid_eur, payment_status, payment_mode, status, stripe_session_id, balance_settled_method, contact_id, staff_id, created_by_role",
    )
    .eq("id", bookingId)
    .single();

  if (!booking) {
    console.error("[handleBookingPaid] booking not found:", bookingId);
    return;
  }

  // Redsys retries its notification, so the status is not enough to tell a
  // retry: key on the order. One `payment/paid` (or `payment/duplicate`) entry
  // per Redsys order, ever. And a SECOND order authorised for a booking that
  // already holds money (two tabs, an old page) is a duplicate: recorded and
  // owed back, never added to the booking.
  const orderId =
    notifiedOrderId ?? (booking.stripe_session_id as string | null) ?? null;
  const received =
    Number.isFinite(amountCents) && amountCents > 0 ? amountCents / 100 : 0;
  let history: PaymentEntry[] = [];
  if (orderId) {
    history = await paymentEntries(bookingId);
    const arrival = judgeArrival(
      booking as Parameters<typeof judgeArrival>[0],
      history,
      orderId,
    );
    if (arrival.kind === "retry") return;
    if (arrival.kind === "duplicate") {
      await recordDuplicatePayment({
        bookingId,
        orderId,
        amountEur: received,
        firstOrderId: arrival.firstOrderId,
      });
      return;
    }
  }

  // The first money to arrive is what turns the request into a session someone
  // has to be there for; a second payment on the same booking is not news.
  const firstPayment =
    booking.payment_status !== "deposit_paid" &&
    booking.payment_status !== "paid";

  // A booking the team made and sent a payment link for keeps the price of its
  // place until the money arrives (the checkout does not rewrite it, so a
  // client who pays at the counter instead is charged the centre's price): the
  // money is judged against what THIS order was opened to charge, read from
  // its `payment/checkout` entry, and that figure becomes the booking's price
  // in the same write. Null for every web booking (their checkout already
  // wrote it) and when the entry cannot be found: the stored price is used.
  const linkCharge =
    orderId &&
    (DESK_ROLES as readonly string[]).includes(
      (booking.created_by_role as string | null) ?? "",
    )
      ? checkoutChargeOf(history, orderId)
      : null;

  // A numeric column can arrive as a string.
  const priceEur =
    linkCharge ?? (booking.price_eur == null ? 0 : Number(booking.price_eur));
  const paidEur = Number(booking.amount_paid_eur ?? 0) + received;
  const paymentStatus = paymentStatusAfter(paidEur, priceEur);
  const owedEur = amountOwed(priceEur, paidEur);

  // Conditioned on the amount read above: two notifications arriving together
  // both pass the event check, and only one of them may add the money.
  // "First payment wins", in ONE statement: the booking is marked paid only
  // while it is still unpaid (state and amount as read), and the order that
  // paid it is written with it (`stripe_session_id`), so whoever loses can
  // tell which order won. It also hands back the price the row has AT the
  // write: the checkout rewrites `price_eur` at every opening (a coupon, a
  // discount), so the one read above may already be an older price than the
  // one this money is judged against.
  const apply = (confirm: boolean) =>
    adminClient.database
      .from("bookings")
      .update({
        payment_status: paymentStatus,
        amount_paid_eur: paidEur,
        ...(linkCharge !== null
          ? { price_eur: linkCharge, payment_mode: "full" }
          : {}),
        ...(confirm ? { status: "confirmed" } : {}),
        ...(orderId ? { stripe_session_id: orderId } : {}),
      })
      .eq("id", bookingId)
      .eq("amount_paid_eur", Number(booking.amount_paid_eur ?? 0))
      .in("payment_status", ["pending", "failed"])
      .select("id, price_eur");
  let { data: applied, error: applyError } = await apply(true);
  // The money always lands. A booking that did not hold its hour (a draft, or
  // one the cron released) cannot be confirmed onto an hour another booking
  // of the same professional now holds: the database refuses the overlap
  // (`bookings_no_overlap`). Without this the refusal would read as "not
  // applied" and the payment would go unrecorded. So the money is recorded on
  // the booking as it stands, unconfirmed, the history says why, the office
  // is told, and the client is not sent a confirmation for an hour she does
  // not have: the team finds her another hour or returns the money.
  const slotLost = isSlotTaken(applyError);
  if (slotLost) ({ data: applied, error: applyError } = await apply(false));
  if (applyError) {
    console.error("[handleBookingPaid] payment write failed:", applyError);
  }
  if (((applied ?? []) as unknown[]).length === 0) {
    // Another notification paid it between our read and our write. Judged
    // again on the booking as it now is: paid under ANOTHER order, this one is
    // a duplicate (recorded, owed back, the office told, exactly as when they
    // arrive one after the other); paid under THIS order, a retry.
    if (orderId) {
      const { data: now } = await adminClient.database
        .from("bookings")
        .select(
          "payment_status, payment_mode, amount_paid_eur, stripe_session_id, balance_settled_method",
        )
        .eq("id", bookingId)
        .maybeSingle();
      const again = judgeArrival(
        (now ?? booking) as Parameters<typeof judgeArrival>[0],
        await paymentEntries(bookingId),
        orderId,
      );
      if (again.kind === "duplicate") {
        await recordDuplicatePayment({
          bookingId,
          orderId,
          amountEur: received,
          firstOrderId: again.firstOrderId,
        });
      } else if (again.kind === "apply") {
        // Still unpaid and yet not written: the booking changed some other
        // way. Loud, so the money is looked for.
        console.error("[handleBookingPaid] payment not applied", {
          bookingId,
          orderId,
          amountCents,
        });
      }
    }
    return;
  }

  // Paid MORE than the booking costs now: the client paid a bank page opened
  // at an older, higher price (a coupon or a discount lowered it since), or
  // the price moved while the notification was in flight. Judged in cents
  // against the price as the write saw it, never against `Ds_Amount` of an
  // earlier order. A booking with no price, and a deposit that is still short
  // of it, are never flagged. When the hour was lost the WHOLE payment is
  // already owed (below), so no excess is split out of it.
  const writtenPrice = (applied as { price_eur?: unknown }[])[0]?.price_eur;
  const priceAtWrite =
    writtenPrice == null || !Number.isFinite(Number(writtenPrice))
      ? priceEur
      : Number(writtenPrice);
  const overpaidEur = slotLost ? 0 : amountOverpaid(priceAtWrite, paidEur);

  // The money wins: a booking the cron released as unpaid comes back when the
  // bank finally answers. But its hour may have been given to somebody else in
  // between, so the entry says so and the staff notice below goes out.
  const revived = booking.status === "cancelled";
  const paidEvent: BookingEventInput = {
    bookingId,
    channel: "payment",
    event: "paid",
    // Nobody pressed anything: this arrives from Redsys' notification.
    actorRole: "system",
    summary:
      (owedEur > 0
        ? `Depósito recibido · ${formatPrice(received, "es")} · pendiente ${formatPrice(owedEur, "es")}`
        : `Pago recibido · ${formatPrice(received, "es")}`) +
      (slotLost
        ? " · la hora ya la tiene otra reserva de esta profesional: la reserva queda sin confirmar; buscarle otra hora o devolver el pago"
        : revived
          ? " · la reserva había caducado: comprobar que la hora sigue libre"
          : ""),
    providerId: orderId,
    payload: {
      orderId,
      amountEur: received,
      owedEur,
      currency: "EUR",
      ...(slotLost ? { slotTaken: true } : {}),
    },
  };
  // The excess of an overpayment goes in the SAME insert as the payment: a
  // failure between two writes would leave a booking whose payment is on
  // record and whose excess is not, and `judgeArrival` would call any repeat
  // a `retry` (see `overpaidEvents`). An ordinary payment is written exactly
  // as it always was. One debt per Redsys order, ever: when the history
  // already holds this order's, nothing more is added.
  const excess =
    overpaidEur > 0 && !(orderId && hasOverpaidDebt(history, orderId))
      ? overpaidEvents({
          bookingId,
          orderId,
          paidEur,
          priceEur: priceAtWrite,
          overpaidEur,
        })
      : [];
  if (excess.length === 0) await recordBookingEvent(paidEvent);
  else await recordBookingEvents([paidEvent, ...excess]);

  // Paid, but for an hour another booking holds: the money is recorded above
  // and owed back unless the team finds her another hour. A `refund_owed`,
  // the office's own email ("reembolsar o recolocar") and the client's ("your
  // payment arrived, the hour was taken, we will call you"). Nothing goes on
  // the calendars and nobody is told "confirmed".
  if (slotLost) {
    await recordSlotTakenPayment({
      bookingId,
      orderId,
      amountEur: received,
      locale: await contactLocale(
        adminClient,
        booking.contact_id as string | null,
        booking.email as string,
      ),
    });
    return;
  }

  // The booking stays paid and confirmed (the client paid and is entitled to
  // her session, whichever way she got here: a revived one included); only the
  // excess is owed back, told to the office before anything below that could
  // stop the function. It never throws.
  if (excess.length > 0) {
    await tellOfficeOfOverpayment({
      bookingId,
      orderId,
      paidEur,
      priceEur: priceAtWrite,
      overpaidEur,
    });
  }

  await announceBooking(bookingId, booking, {
    received,
    owedEur,
    firstPayment,
  });
}

/**
 * A booking confirmed by a gift card (`app/lib/gifts/online.ts`): what follows
 * a payment, with no money in it. SERVER ONLY, called once the card is taken.
 */
export async function announceGiftBooking(bookingId: string): Promise<void> {
  const { data: booking } = await getAdminClient()
    .database.from("bookings")
    .select(
      "first_name, last_name, email, service_id, service_title, date, time, duration, contact_id, staff_id",
    )
    .eq("id", bookingId)
    .maybeSingle();
  if (!booking) return;
  await announceBooking(bookingId, booking, {
    received: 0,
    owedEur: 0,
    firstPayment: true,
    gift: true,
  });
}

/** Calendars, team, contact and client, once a booking is settled. */
async function announceBooking(
  bookingId: string,
  booking: Record<string, unknown>,
  {
    received,
    owedEur,
    firstPayment,
    gift = false,
  }: {
    received: number;
    owedEur: number;
    firstPayment: boolean;
    gift?: boolean;
  },
): Promise<void> {
  const adminClient = getAdminClient();

  // The booking has just become one somebody has to be there for, so it goes
  // on the calendars now rather than at the next quarter past the hour.
  await pushBookingToCalendars(bookingId);

  if (firstPayment) {
    await notifyStaffOfPaidBooking(bookingId);
    if (booking.staff_id) {
      await notifyStaffOnWhatsApp({
        bookingId,
        staffId: booking.staff_id as string,
        event: "assigned",
      });
    }
  }

  // The contact of a paid web booking: found by its address, or created with
  // the booking's name when there is none, and made a client when it was a
  // lead (a member stays a member). An EXISTING contact is never changed here
  // (`link`, decided by the owner on 2026-11-24): the booking's name is
  // whatever was typed in the public form, maybe by somebody else.
  try {
    const db = adminClient.database;
    const contactId = await writeContact(
      db,
      {
        email: booking.email as string,
        firstName: (booking.first_name as string | null) ?? "",
        lastName: (booking.last_name as string | null) ?? "",
        phone: null,
        language: null,
        gender: null,
        newsletter: null,
        whatsappMarketing: null,
      },
      "link",
    );
    if (contactId) {
      await db.rpc("promote_contact_to_client", { p_contact_id: contactId });
    }
  } catch {
    // fail-open: contact sync must not block payment confirmation
  }

  const locale = await contactLocale(
    adminClient,
    booking.contact_id as string | null,
    booking.email as string,
  );
  const consentUrl = await pendingConsentUrl(
    {
      contactId: booking.contact_id as string | null,
      email: booking.email as string,
    },
    locale,
  );
  const date = formatLongDate(booking.date as string, locale);
  // Stored in English: the client reads it in her own language.
  const service = serviceNameIn(locale, {
    id: booking.service_id as string | null,
    title: booking.service_title as string | null,
  });
  const legacySubject =
    locale === "es"
      ? "Tu reserva en Essentia está confirmada"
      : "Your Essentia booking is confirmed";
  // What the client reads, which may be shorter than what is reserved.
  const duration = await readClientDuration(
    adminClient.database,
    bookingId,
    booking.duration as string,
  );
  // The admin's version of the message, if they edited it; otherwise (or if
  // reading it fails) `legacy` and the email goes out as it always has.
  const custom = await renderMessageEmail({
    key: "booking_paid",
    locale,
    vars: {
      first_name: booking.first_name as string,
      service,
      date,
      time: booking.time as string,
      duration,
      amount_paid: received > 0 ? formatPrice(received, locale) : "",
      amount_due: owedEur > 0 ? formatPrice(owedEur, locale) : "",
      consent_url: consentUrl ?? "",
    },
    blocks: () =>
      fixedBlocksByKind("booking_paid", {
        locale,
        service,
        date,
        time: booking.time as string,
        duration,
        dateIso: booking.date as string,
        paidEur: received,
        owedEur,
        gift,
        consentUrl,
      }),
  });
  if (custom.kind === "skip") {
    // Switched off in the list of Messages: the payment stands, the client is
    // not written to, and the history says why (a client who paid and heard
    // nothing is exactly what the centre has to be able to explain).
    await recordBookingEvent({
      bookingId,
      channel: "email",
      event: "paid",
      actorRole: "system",
      recipient: booking.email as string,
      summary: emailOffSummary("booking_paid"),
      status: "skipped",
      error: OFF_REASON,
    });
  } else {
    const { error } = await sendEmail({
      to: booking.email as string,
      subject: custom.kind === "custom" ? custom.subject : legacySubject,
      html:
        custom.kind === "custom"
          ? custom.html
          : bookingConfirmationEmail({
              name: booking.first_name as string,
              serviceName: service,
              date,
              time: booking.time as string,
              duration,
              dateIso: booking.date as string,
              locale,
              paidEur: received,
              owedEur,
              gift,
              consentUrl,
            }),
    });

    if (error) {
      console.error("[announceBooking] email failed:", error);
    }
  }

  // The WhatsApp confirmation, last and only for the FIRST payment: unlike the
  // email, a deposit followed by the balance must not message the client twice.
  // It needs a saved WhatsApp row for this message and the client's
  // booking-notice consent, costs one read when there is none, and never
  // throws.
  if (firstPayment) {
    try {
      await notifyClientOnWhatsApp({
        bookingId,
        key: "booking_paid",
        event: "paid",
        locale,
        actorRole: "system",
      });
    } catch (err) {
      // It does not throw; this is for the day it does.
      console.error("[announceBooking] client WhatsApp failed:", err);
    }
  }
}

/** The booking's payment history, oldest first; empty when unreadable. */
async function paymentEntries(bookingId: string): Promise<PaymentEntry[]> {
  const { data } = await getAdminClient()
    .database.from("booking_events")
    .select("event, actor_role, provider_id, payload, created_at, status")
    .eq("booking_id", bookingId)
    .eq("channel", "payment")
    .order("created_at", { ascending: true });
  return (data ?? []) as PaymentEntry[];
}
