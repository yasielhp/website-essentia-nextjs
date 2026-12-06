import { getAdminClient } from "@/lib/insforge-admin";
import { getAppUrl } from "@/lib/env";
import { sendEmail } from "@/emails/send";
import {
  bookingPaymentIncompleteEmail,
  bookingPaymentIncompleteSubject,
} from "@/emails/templates/booking-payment-incomplete";
import { fixedBlocksByKind } from "@/lib/messages/fixed-blocks";
import { renderMessageEmail } from "@/lib/messages/render";
import { emailOffSummary, OFF_REASON } from "@/lib/messages/off-note";
import { recordBookingEvent } from "@/lib/booking-events/record";
import { formatLongDate } from "@/lib/format-date";
import { serviceNameIn } from "@/lib/services/service-name";
import { contactLocale } from "@/lib/contacts/contact-locale";
import { resumeTokenFor, resumeUrl } from "./resume-token";

/**
 * The «payment not completed» email (`booking_payment_incomplete`): sent ONCE
 * to the client of a web booking released because its payment never arrived.
 * The expiry cron (`expireUnpaidBookings`) sends it: for a booking it releases
 * itself (left at the bank half an hour), and for one she let go at the bank
 * («Cancelar» there, or «Empezar de nuevo»: `releaseAbandonedBooking`, which
 * releases at once and sends nothing) half an hour after that release; in both
 * cases only when her address has made no booking since (`bookedAgain`). The
 * booking was not made and its hour is free again; a button takes her back to
 * the form, filled in with the same values, on the step that pays (a signed
 * link, 72 hours: `resume-token.ts`, `resumeBooking`).
 *
 * Nothing is sent to her before the payment: her first email is the paid
 * confirmation.
 *
 * SERVER ONLY. Best effort and NEVER throws: the release it follows is already
 * written, and nothing here may stop the cron from releasing the next one.
 * Like every client email it leaves a line in the booking's history (channel
 * `email`, event `payment_incomplete`): `sent` with Resend's id, `failed` with
 * the reason, or `skipped` when the message is switched off in Settings
 * (`message_off`, as every sender writes it). That line is also what makes it
 * once per booking: a booking whose history already has one is never written
 * to again, and a history that cannot be read sends nothing (a second email is
 * the one outcome this must not have).
 *
 * The language is the one the paid confirmation would use (`contactLocale`:
 * the contact's, else Spanish).
 */

export const PAYMENT_INCOMPLETE_EVENT = "payment_incomplete" as const;

const KEY = "booking_payment_incomplete" as const;

/** What happened, for the cron's log: `none` is "nothing to send, nothing written". */
export type PaymentIncompleteOutcome = "sent" | "failed" | "skipped" | "none";

type BookingRow = {
  status: string | null;
  email: string | null;
  first_name: string | null;
  service_id: string | null;
  service_title: string | null;
  tier_id: string | null;
  date: string | null;
  time: string | null;
  contact_id: string | null;
};

/** `HH:MM`, whatever the column hands back (`10:30:00` from a time column). */
const hourMinute = (time: string | null): string =>
  /^\d{2}:\d{2}/.test(time ?? "") ? (time as string).slice(0, 5) : "";

async function tierLabel(
  db: ReturnType<typeof getAdminClient>["database"],
  tierId: string | null,
): Promise<string> {
  if (!tierId) return "";
  try {
    const { data } = await db
      .from("service_tiers")
      .select("label")
      .eq("id", tierId)
      .maybeSingle();
    return (data as { label: string | null } | null)?.label ?? "";
  } catch {
    return "";
  }
}

export async function notifyPaymentIncomplete(
  bookingId: string,
  now: Date = new Date(),
): Promise<PaymentIncompleteOutcome> {
  try {
    const client = getAdminClient();
    const db = client.database;

    const { data, error } = await db
      .from("bookings")
      .select(
        "status, email, first_name, service_id, service_title, tier_id, date, time, contact_id",
      )
      .eq("id", bookingId)
      .maybeSingle();
    if (error) {
      console.error("[payment-incomplete] the booking could not be read");
      return "none";
    }
    const row = data as BookingRow | null;
    // Released, and still so: money that revived it in the meantime (the
    // Redsys webhook's "the money wins") means there is nothing to tell her.
    if (!row || row.status !== "cancelled") return "none";
    const to = row.email?.trim() ?? "";
    if (!to) return "none";

    // Once per booking, whatever became of the first one.
    const { data: before, error: historyError } = await db
      .from("booking_events")
      .select("id")
      .eq("booking_id", bookingId)
      .eq("channel", "email")
      .eq("event", PAYMENT_INCOMPLETE_EVENT)
      .limit(1);
    if (historyError) {
      console.error(
        "[payment-incomplete] the history could not be read; nothing sent",
      );
      return "none";
    }
    if (((before ?? []) as unknown[]).length > 0) return "none";

    const locale = await contactLocale(client, row.contact_id, to).catch(
      () => "es" as const,
    );
    const link = resumeUrl(getAppUrl(), locale, resumeTokenFor(bookingId, now));
    // Stored in English: the client reads it in her own language.
    const service = serviceNameIn(locale, {
      id: row.service_id,
      title: row.service_title,
    });
    const sessionType = await tierLabel(db, row.tier_id);
    const date = formatLongDate(row.date, locale);
    const time = hourMinute(row.time);
    const firstName = row.first_name ?? "";

    const rendered = await renderMessageEmail({
      key: KEY,
      locale,
      vars: {
        first_name: firstName,
        service,
        session_type: sessionType,
        date,
        time,
        resume_url: link,
      },
      blocks: () =>
        fixedBlocksByKind(KEY, {
          locale,
          service,
          sessionType,
          date,
          time,
          resumeUrl: link,
        }),
    });

    const entry = {
      bookingId,
      channel: "email" as const,
      event: PAYMENT_INCOMPLETE_EVENT,
      recipient: to,
      actorRole: "system" as const,
    };

    if (rendered.kind === "skip") {
      // Switched off in Settings: nothing is sent, and the history says so.
      await recordBookingEvent({
        ...entry,
        summary: emailOffSummary(KEY),
        status: "skipped",
        error: OFF_REASON,
      });
      return "skipped";
    }

    const subject =
      rendered.kind === "custom"
        ? rendered.subject
        : bookingPaymentIncompleteSubject(locale);
    const html =
      rendered.kind === "custom"
        ? rendered.html
        : bookingPaymentIncompleteEmail({
            name: firstName,
            service,
            date,
            time,
            resumeUrl: link,
            locale,
          });

    try {
      const { error: sendError, id } = await sendEmail({ to, subject, html });
      await recordBookingEvent(
        sendError
          ? {
              ...entry,
              summary: subject,
              status: "failed",
              error: sendError.message,
            }
          : { ...entry, summary: subject, status: "sent", providerId: id },
      );
      return sendError ? "failed" : "sent";
    } catch (err) {
      await recordBookingEvent({
        ...entry,
        summary: subject,
        status: "failed",
        error: err instanceof Error ? err.message : String(err),
      });
      return "failed";
    }
  } catch (err) {
    console.error(
      "[payment-incomplete] not sent:",
      err instanceof Error ? err.message : "unknown",
    );
    return "failed";
  }
}
