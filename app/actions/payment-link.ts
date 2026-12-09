"use server";

import { z } from "zod";
import { AuthError, requireRole } from "@/lib/auth-guard";
import { createRateLimiter } from "@/lib/campaigns/rate-limit";
import {
  issuePaymentLinkCore,
  type IssuePaymentLinkReply,
} from "@/lib/bookings/issue-payment-link";
import {
  paymentLinkStateCore,
  type PaymentLinkStateReply,
} from "@/lib/bookings/payment-link-state";

/**
 * The payment link of a booking the team made «pendiente de pago» (point 2.5
 * of the corrections): make one, and read the state of the booking's link.
 * The team only (admin, staff and partner, the roles of the dashboard); WHICH
 * bookings is decided inside by `bookingAccess` (a partner only hers). What
 * makes a booking eligible, the 24-hour expiry and the deadline written to
 * its history are in `app/lib/bookings/{payment-link,issue-payment-link}.ts`.
 * `session` is the answer to a token that is missing, expired or not the
 * team's: nothing is read or written.
 *
 * A module of actions exports ONLY async functions: the shapes of the answers
 * are in the libraries.
 */

const strict = z.strictObject({ bookingId: z.guid() });

/** A brake on a stuck button, per member of the team, in memory. */
const brake = createRateLimiter({ max: 30, windowMs: 10 * 60_000 });

/** Makes a payment link and says until when it works. */
export async function createPaymentLink(
  accessToken: string | null,
  input: unknown,
): Promise<IssuePaymentLinkReply | { ok: false; error: "session" }> {
  let actor;
  try {
    actor = await requireRole(accessToken);
  } catch (err) {
    if (err instanceof AuthError) return { ok: false, error: "session" };
    throw err;
  }
  const parsed = strict.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  // After the role check: a stranger cannot spend anybody's turn.
  if (!brake.take(actor.userId)) return { ok: false, error: "failed" };
  return issuePaymentLinkCore(actor, parsed.data.bookingId);
}

/** Whether a link can be made for this booking, and how long its hour is held. */
export async function getPaymentLinkState(
  accessToken: string | null,
  input: unknown,
): Promise<PaymentLinkStateReply | { ok: false; error: "session" }> {
  let actor;
  try {
    actor = await requireRole(accessToken);
  } catch (err) {
    if (err instanceof AuthError) return { ok: false, error: "session" };
    throw err;
  }
  return paymentLinkStateCore(actor, input);
}
