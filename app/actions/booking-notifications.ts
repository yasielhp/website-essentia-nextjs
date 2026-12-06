"use server";

import { AuthError, requireRole } from "@/lib/auth-guard";
import { bookingAccess } from "@/lib/bookings/booking-access";
import { actorFromToken } from "@/lib/booking-events/record";
import {
  notifyBookingCore,
  readBookingNotification,
  type BookingNotificationPayload,
} from "@/lib/bookings/notify";

/**
 * Sends the client (and optionally staff) email for a booking event.
 *
 * Every event is a staff operation and requires a dashboard role, for a
 * booking this member may act on. There is no anonymous event any more: the
 * public form's request-received email was retired on 2026-12-06, and with it
 * the one door a caller without a session could knock on. The work itself is
 * `notifyBookingCore`, which the MCP tools call too.
 *
 * The payload is read before anything else (`readBookingNotification`): its
 * types are only TypeScript's word, and this is a public endpoint. What can be
 * repaired is (a text is cut, and the email still goes); what cannot (an event
 * nobody sends, `received` included) is answered `invalidInput`, with nothing
 * read, nothing sent and nothing thrown.
 */
export async function notifyBooking(
  accessToken: string | null,
  input: BookingNotificationPayload,
): Promise<
  { ok: true } | { ok: false; error: "invalidInput" | "unauthorized" }
> {
  const payload = readBookingNotification(input);
  if (!payload) return { ok: false, error: "invalidInput" };

  try {
    const actor = await requireRole(accessToken);
    // The team's events go out only for a booking this member may act on:
    // admin and staff any, a partner only her own.
    if (!(await bookingAccess(actor, payload.bookingId)).ok) {
      return { ok: false, error: "unauthorized" };
    }
  } catch (err) {
    if (err instanceof AuthError) return { ok: false, error: "unauthorized" };
    throw err;
  }

  await notifyBookingCore(payload, await actorFromToken(accessToken));
  return { ok: true };
}
