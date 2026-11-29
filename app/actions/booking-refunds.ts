"use server";

import { z } from "zod";
import { ADMIN_ROLES, AuthError, requireRole } from "@/lib/auth-guard";
import { getAdminClient } from "@/lib/insforge-admin";
import { recordBookingEvent } from "@/lib/booking-events/record";
import type { BookingEventActorRole } from "@/lib/booking-events/types";
import { readRefundContext } from "@/lib/bookings/refunds";
import {
  OVERPAID_REASON,
  REFUNDED,
  duplicateRefunds,
  excessPatch,
  lifecycleOpen,
  markNowEur,
  onlinePayment,
  overpaidOwed,
  refundPatch,
  refundState,
  refundView,
  refundedEur,
  suspectedOnline,
  type BookingRefundView,
  refundOpen,
  type MarkRefundError,
} from "@/lib/bookings/refund-rules";
import { formatPrice } from "@/utils/format";

/**
 * The online payment of a booking and where its refund stands: the Redsys
 * order number, what was paid online, "Reembolso pendiente" or "Reembolsado",
 * and whether this person may mark it as refunded. Administrators and staff
 * only (a partner sees none of it), read with the service key because the
 * history it comes from is closed to the browser.
 */
export async function fetchBookingRefund(
  accessToken: string | null,
  bookingId: string,
): Promise<BookingRefundView | null> {
  let role: string;
  try {
    ({ role } = await requireRole(accessToken, ["admin", "staff"]));
  } catch (err) {
    if (err instanceof AuthError) return null;
    throw err;
  }
  if (!bookingId) return null;

  try {
    const ctx = await readRefundContext(bookingId);
    if (!ctx) return null;
    return refundView(ctx.booking, ctx.entries, role === "admin");
  } catch (err) {
    console.error("[booking-refunds] could not read the payment:", err);
    return null;
  }
}

const markSchema = z
  .object({
    bookingId: z.string().uuid(),
    // Whole cents: a fraction of one is refused, never rounded away.
    amountEur: z
      .number()
      .finite()
      .positive()
      .max(100_000)
      .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6),
    note: z.string().trim().max(500).optional(),
    /** A duplicate payment's own order: marks THAT payment as returned. */
    duplicateOrderId: z
      .string()
      .regex(/^[0-9A-Za-z]{4,12}$/)
      .optional(),
  })
  .strict();

/**
 * Records that money paid online was returned: by hand, in the Redsys portal,
 * BEFORE pressing this. It returns nothing itself. Administrators only.
 *
 * Only on a cancelled booking (or one whose hour was taken, or one that
 * stays paid with an EXCESS owed), and never more than is left to return
 * (what Redsys took, less what was already returned, and at most what the
 * booking still holds; on a booking that stays paid, only the excess). All of
 * it makes the booking `refunded`, which the ledger stops counting as income;
 * part of it lowers `amount_paid_eur`, so the rest stays income: returning the
 * excess leaves the booking paid and confirmed, holding exactly its price.
 * Who and when go into the history with the amount, the order number and the
 * note. The write is conditioned on the state just read, so a double click or
 * two administrators at once record it once.
 */
export async function markBookingRefunded(
  accessToken: string | null,
  input: {
    bookingId: string;
    amountEur: number;
    note?: string;
    duplicateOrderId?: string;
  },
): Promise<{ error: MarkRefundError | null }> {
  let actor;
  try {
    actor = await requireRole(accessToken, ADMIN_ROLES);
  } catch (err) {
    if (err instanceof AuthError) return { error: "unauthorized" };
    throw err;
  }

  const parsed = markSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { bookingId, amountEur } = parsed.data;
  const note = parsed.data.note || null;

  const ctx = await readRefundContext(bookingId);
  if (!ctx) return { error: "not_found" };
  // Without the history, what was paid and already returned is unknown.
  if (!ctx.historyRead) return { error: "failed" };
  const { booking, entries } = ctx;

  // A duplicate payment: returned on its own order, whatever the booking's
  // state, and the booking is not touched (it never counted that money).
  if (parsed.data.duplicateOrderId) {
    const duplicate = duplicateRefunds(entries).find(
      (d) => d.orderId === parsed.data.duplicateOrderId,
    );
    if (!duplicate || duplicate.owedEur <= 0) {
      return { error: "nothing_to_refund" };
    }
    if (Math.round(amountEur * 100) > Math.round(duplicate.owedEur * 100)) {
      return { error: "exceeds" };
    }
    await recordBookingEvent({
      bookingId,
      channel: "payment",
      event: REFUNDED,
      actorId: actor.userId,
      actorRole: actor.role as BookingEventActorRole,
      summary:
        `Reembolso hecho · ${formatPrice(amountEur, "es")} · pedido ${duplicate.orderId} · pago duplicado` +
        (note ? ` · ${note}` : ""),
      providerId: duplicate.orderId,
      payload: {
        amountEur,
        orderId: duplicate.orderId,
        note,
        duplicate: true,
      },
    });
    return { error: null };
  }

  // A cancelled booking, or one whose payment arrived for an hour already
  // taken: that one is not cancelled first (it may yet get another hour).
  if (!refundOpen(booking, entries)) return { error: "not_cancelled" };

  const online = onlinePayment(booking, entries);
  // The Redsys payment on record, or, with none, what the booking held under
  // its order: the administrator checked the portal before pressing this.
  const orderId =
    online.orderId ?? suspectedOnline(booking, entries)?.orderId ?? null;
  const max = markNowEur(booking, entries);
  if (max <= 0) return { error: "nothing_to_refund" };
  if (Math.round(amountEur * 100) > Math.round(max * 100)) {
    return { error: "exceeds" };
  }

  // A booking that is neither cancelled nor a draft whose hour was taken stays
  // paid and confirmed: what is returned is the EXCESS of an overpayment, and
  // it is written as such. Its books are lowered by at most what they hold
  // above the price and `payment_status` is never touched (`excessPatch`:
  // `refundPatch` would turn the booking `refunded` when the amount reached
  // what it holds, and lower it below its price when staff had already fixed
  // the amount by hand). A cancelled booking whose payment goes back is the
  // ordinary return; when what it returns is only what the page showed as the
  // excess it is still tagged as that, so it settles the excess and nothing
  // else.
  const excessOnly = !lifecycleOpen(booking, entries);
  const state = refundState(booking, entries, online);
  const excess =
    excessOnly ||
    (state.kind === "owed" &&
      state.overpaid === true &&
      Math.round(amountEur * 100) <= Math.round(state.amountEur * 100));
  const excessOrder = excess
    ? (overpaidOwed(entries).orderId ?? orderId)
    : orderId;

  const patch = excessOnly
    ? excessPatch(booking, entries, amountEur)
    : refundPatch(booking, amountEur, refundedEur(entries));
  const whole = "payment_status" in patch;
  const { data, error } = await getAdminClient()
    .database.from("bookings")
    .update(patch)
    .eq("id", bookingId)
    .eq("status", booking.status ?? "")
    .eq("payment_status", booking.payment_status ?? "")
    .eq("amount_paid_eur", Number(booking.amount_paid_eur ?? 0))
    .select("id");
  if (error) return { error: "failed" };
  if (((data ?? []) as unknown[]).length === 0) return { error: "conflict" };

  await recordBookingEvent({
    bookingId,
    channel: "payment",
    event: REFUNDED,
    actorId: actor.userId,
    actorRole: actor.role as BookingEventActorRole,
    summary:
      `Reembolso hecho · ${formatPrice(amountEur, "es")}` +
      (excessOrder ? ` · pedido ${excessOrder}` : "") +
      (excess ? " · lo que sobraba del pago" : "") +
      (whole ? "" : " · parcial") +
      (note ? ` · ${note}` : ""),
    providerId: excessOrder,
    payload: {
      amountEur,
      orderId: excessOrder,
      whole,
      note,
      ...(excess ? { reason: OVERPAID_REASON } : {}),
    },
  });

  return { error: null };
}
