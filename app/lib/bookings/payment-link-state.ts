import { z } from "zod";
import type { AuthContext } from "@/lib/auth-guard";
import { getAdminClient } from "@/lib/insforge-admin";
import { bookingAccess } from "./booking-access";
import {
  payLinkDeadline,
  payLinkProblem,
  type PayLinkProblem,
  type PayLinkRow,
} from "./payment-link";

/**
 * What the booking's page says about its payment link: whether one can be
 * made (`payLinkProblem`, the same rules the maker applies) and, when it has
 * had links, until when its hour is held (`payLinkDeadline`, what the cron
 * releases it by). Read only, for the team, and `bookingAccess` decides which
 * bookings (a partner only hers). SERVER ONLY.
 */

const input = z.strictObject({ bookingId: z.guid() });

export type PaymentLinkStateReply =
  | {
      ok: true;
      /** A link can be made now. */
      canIssue: boolean;
      /** Why not, when it cannot. */
      problem: PayLinkProblem | null;
      /** The hold on the hour, UTC with milliseconds; null if it has no link. */
      heldUntil: string | null;
    }
  | { ok: false; error: "invalid" | "not_found" | "forbidden" | "failed" };

export async function paymentLinkStateCore(
  actor: Pick<AuthContext, "userId" | "role">,
  raw: unknown,
  now: Date = new Date(),
): Promise<PaymentLinkStateReply> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const access = await bookingAccess(actor, parsed.data.bookingId);
  if (!access.ok) return { ok: false, error: access.error };

  try {
    const db = getAdminClient().database;
    const { data, error } = await db
      .from("bookings")
      .select(
        "status, payment_status, amount_paid_eur, created_by_role, location, tier_id, date, time",
      )
      .eq("id", access.booking.id)
      .maybeSingle();
    if (error) return { ok: false, error: "failed" };
    if (!data) return { ok: false, error: "not_found" };
    const events = await db
      .from("booking_events")
      .select("channel, event, created_at, payload")
      .eq("booking_id", access.booking.id)
      .eq("channel", "payment");
    if (events.error) return { ok: false, error: "failed" };

    const problem = payLinkProblem(data as PayLinkRow, now);
    const deadline = payLinkDeadline(
      (events.data ?? []) as Parameters<typeof payLinkDeadline>[0],
    );
    return {
      ok: true,
      canIssue: problem === null,
      problem,
      heldUntil: deadline ? deadline.toISOString() : null,
    };
  } catch {
    return { ok: false, error: "failed" };
  }
}
