import type { AuthContext } from "@/lib/auth-guard";
import { getAdminClient } from "@/lib/insforge-admin";
import { getAppUrl } from "@/lib/env";
import { contactLocale } from "@/lib/contacts/contact-locale";
import { bookingAccess } from "./booking-access";
import { sessionStartsAt } from "./cancellation-window";
import { payTokenFor, payUrl } from "./pay-token";
import {
  payLinkExpiry,
  payLinkProblem,
  type PayLinkProblem,
  type PayLinkRow,
} from "./payment-link";

/**
 * Makes a payment link for a booking the team made «pendiente de pago»
 * (`payment-link.ts` has the rules). SERVER ONLY, and for the team: the action
 * that calls it checks the role, and `bookingAccess` here decides WHICH
 * bookings (admin and staff any, a partner only hers).
 *
 * Making a link WRITES the deadline: one `payment/payment_link` entry in the
 * booking's history, whose payload carries the expiry. That entry is what the
 * cron releases the hour by, so unlike every other history line it is not
 * best effort: if it cannot be written there is no link (a link whose hour
 * would never be released is worse than no link).
 *
 * Making another link does not undo the earlier ones (they work until their
 * own expiry) and extends the hold, up to 24 hours from now; the booking's
 * state is judged again by the checkout every time somebody pays.
 */

export type IssuePaymentLinkReply =
  | {
      ok: true;
      bookingId: string;
      /** The whole address to send, in the client's language. */
      url: string;
      locale: "en" | "es";
      /** UTC, with milliseconds. */
      expiresAt: string;
    }
  | {
      ok: false;
      error: "invalid" | "not_found" | "forbidden" | "failed" | PayLinkProblem;
    };

const COLUMNS =
  "id, status, payment_status, amount_paid_eur, created_by_role, location, tier_id, date, time, contact_id, email";

type Row = PayLinkRow & {
  id: string;
  contact_id: string | null;
  email: string;
};

const WHEN = new Intl.DateTimeFormat("es-ES", {
  timeZone: "Atlantic/Canary",
  dateStyle: "short",
  timeStyle: "short",
});

export async function issuePaymentLinkCore(
  actor: Pick<AuthContext, "userId" | "role">,
  rawBookingId: unknown,
  now: Date = new Date(),
): Promise<IssuePaymentLinkReply> {
  const access = await bookingAccess(actor, rawBookingId);
  if (!access.ok) {
    return {
      ok: false,
      error: access.error === "not_found" ? "not_found" : access.error,
    };
  }
  const bookingId = access.booking.id;

  try {
    const client = getAdminClient();
    const { data, error } = await client.database
      .from("bookings")
      .select(COLUMNS)
      .eq("id", bookingId)
      .maybeSingle();
    if (error) return { ok: false, error: "failed" };
    const row = data as Row | null;
    if (!row) return { ok: false, error: "not_found" };

    const problem = payLinkProblem(row, now);
    if (problem) return { ok: false, error: problem };
    const start = sessionStartsAt(row.date, row.time);
    const expiry = start ? payLinkExpiry(now, start) : null;
    if (!expiry) return { ok: false, error: "past" };

    const written = await client.database.from("booking_events").insert([
      {
        booking_id: bookingId,
        channel: "payment",
        event: "payment_link",
        actor_id: actor.userId,
        actor_role: actor.role,
        status: "done",
        summary: `Enlace de pago generado, válido hasta ${WHEN.format(expiry)}`,
        payload: { expiresAt: expiry.toISOString() },
      },
    ]);
    if (written.error) {
      console.error("[payment link] the deadline could not be recorded");
      return { ok: false, error: "failed" };
    }

    // The expiry cron may have released the booking between the read above
    // and the entry just written (it decided on the OLD deadline): read it
    // again, and give no link for a booking that is no longer waiting. The
    // cron re-reads the history right before it releases, too, so the window
    // left is milliseconds wide.
    const { data: after, error: afterError } = await client.database
      .from("bookings")
      .select(COLUMNS)
      .eq("id", bookingId)
      .maybeSingle();
    if (afterError) return { ok: false, error: "failed" };
    const still = after as Row | null;
    if (!still) return { ok: false, error: "not_found" };
    const problemAfter = payLinkProblem(still, now);
    if (problemAfter) return { ok: false, error: problemAfter };

    const locale = await contactLocale(client, row.contact_id, row.email);
    return {
      ok: true,
      bookingId,
      url: payUrl(getAppUrl(), locale, payTokenFor(bookingId, expiry)),
      locale,
      expiresAt: expiry.toISOString(),
    };
  } catch {
    console.error("[payment link] could not make the link");
    return { ok: false, error: "failed" };
  }
}
