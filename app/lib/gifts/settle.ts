import { getAdminClient } from "@/lib/insforge-admin";
import { recordBookingEvent } from "@/lib/booking-events/record";
import type { BookingEventActorRole } from "@/lib/booking-events/types";
import { hoursUntilSession } from "@/lib/bookings/cancellation-window";
import { CANCELLATION_WINDOW_HOURS } from "@/constants/booking";
import { giftHistoryLine } from "./admin";
import { canaryToday } from "./rules";

/**
 * What becomes of a gift card when the booking it paid for is cancelled, or
 * brought back (Terms 3.6): cancelled at least 24 hours ahead, the card works
 * again within its validity; later, or once it has expired, it stays spent,
 * and the team can still put it back by hand («Reponer»).
 *
 * SERVER ONLY, not a Server Action: its callers have decided who is asking.
 * `date` and `time` are the session as it stood when it was cancelled. A
 * booking with no card writes nothing. Never throws.
 */

type Actor = { actorId?: string | null; actorRole: BookingEventActorRole };

export async function settleGiftOnCancel(
  input: Actor & {
    bookingId: string;
    date: string | null;
    time: string | null;
    now?: number;
  },
): Promise<{ gift: boolean; returned: boolean }> {
  try {
    const db = getAdminClient().database;
    const { data } = await db
      .from("gift_cards")
      .select("id, expires_at, delivered_at, redsys_order")
      .eq("redeemed_booking_id", input.bookingId)
      .eq("status", "redeemed")
      .maybeSingle();
    const card = data as {
      id: string;
      expires_at: string | null;
      delivered_at: string | null;
      redsys_order: string | null;
    } | null;
    if (!card) return { gift: false, returned: false };

    const now = input.now ?? Date.now();
    const inTime =
      hoursUntilSession(input.date, input.time, now) >=
      CANCELLATION_WINDOW_HOURS;
    const valid =
      card.expires_at !== null && card.expires_at >= canaryToday(new Date(now));
    let returned = false;
    if (inTime && valid) {
      const { data: back } = await db
        .from("gift_cards")
        .update({
          status: card.delivered_at ? "delivered" : "paid",
          redeemed_at: null,
          redeemed_booking_id: null,
          updated_at: new Date(now).toISOString(),
        })
        .eq("id", card.id)
        .eq("status", "redeemed")
        .eq("redeemed_booking_id", input.bookingId)
        .select("id");
      returned = ((back ?? []) as unknown[]).length > 0;
    }
    await recordBookingEvent({
      bookingId: input.bookingId,
      channel: "system",
      event: "edited",
      actorId: input.actorId ?? null,
      actorRole: input.actorRole,
      summary: returned
        ? giftHistoryLine("repuesta", card.redsys_order)
        : `${giftHistoryLine("no repuesta", card.redsys_order)} · ${
            !inTime
              ? "cancelada con menos de 24 h"
              : valid
                ? "no se pudo guardar: reponerla a mano"
                : "caducada"
          }`,
      payload: { giftCardId: card.id },
    });
    return { gift: true, returned };
  } catch {
    console.error(
      `[gifts] the card of cancelled booking ${input.bookingId} was not settled`,
    );
    return { gift: false, returned: false };
  }
}

/**
 * A cancelled booking paid with a card is brought back: its card is taken
 * again if it is still free, and if it is not (redeemed elsewhere, expired,
 * cancelled) the booking owes its price like any other, so one card never pays
 * for two sessions. The history says which card it was: the row's own link went
 * when the card was put back.
 */
export async function retakeGiftOnReactivation(
  input: Actor & { bookingId: string },
): Promise<void> {
  try {
    const db = getAdminClient().database;
    const { data } = await db
      .from("bookings")
      .select("payment_mode")
      .eq("id", input.bookingId)
      .maybeSingle();
    if (
      (data as { payment_mode: string | null } | null)?.payment_mode !== "gift"
    )
      return;

    // Cancelled late: the card never left the booking.
    const { data: held } = await db
      .from("gift_cards")
      .select("id")
      .eq("redeemed_booking_id", input.bookingId)
      .eq("status", "redeemed")
      .maybeSingle();
    if (held) return;

    const { data: events } = await db
      .from("booking_events")
      .select("payload, created_at")
      .eq("booking_id", input.bookingId)
      .order("created_at", { ascending: false });
    const cardId = (
      (events ?? []) as { payload: { giftCardId?: string } | null }[]
    ).find((e) => e.payload?.giftCardId)?.payload?.giftCardId;

    let order: string | null = null;
    let taken = false;
    if (cardId) {
      const now = new Date();
      const { data: row } = await db
        .from("gift_cards")
        .update({
          status: "redeemed",
          redeemed_at: now.toISOString(),
          redeemed_booking_id: input.bookingId,
          updated_at: now.toISOString(),
        })
        .eq("id", cardId)
        .in("status", ["paid", "delivered"])
        .gte("expires_at", canaryToday(now))
        .select("redsys_order");
      const rows = (row ?? []) as { redsys_order: string | null }[];
      taken = rows.length > 0;
      order = rows[0]?.redsys_order ?? null;
    }
    if (!taken) {
      await db
        .from("bookings")
        .update({ payment_mode: "none", payment_status: "pending" })
        .eq("id", input.bookingId)
        .eq("payment_mode", "gift");
    }
    await recordBookingEvent({
      bookingId: input.bookingId,
      channel: "system",
      event: "edited",
      actorId: input.actorId ?? null,
      actorRole: input.actorRole,
      summary: taken
        ? giftHistoryLine("canjeada", order)
        : "La tarjeta regalo ya no está disponible · la reserva queda pendiente de pago",
      payload: { giftCardId: cardId ?? null },
    });
  } catch {
    console.error(
      `[gifts] the card of reactivated booking ${input.bookingId} was not retaken`,
    );
  }
}

/**
 * The booking the card was redeemed for, marked as paid with it. Only for the
 * card's own session, and conditional on holding nothing (one from before
 * deposits, with no mode, already counts its price and is left alone); a waiting one is confirmed, as the redeem function does.
 * Never throws: the card is redeemed by then, and the ledger shows the booking
 * as it is.
 */
export async function payBookingWithCard(
  bookingId: string,
  cardTierId: string,
): Promise<void> {
  try {
    const db = getAdminClient().database;
    const { data } = await db
      .from("bookings")
      .select(
        "status, payment_status, payment_mode, amount_paid_eur, bonus_id, coupon_id, tier_id",
      )
      .eq("id", bookingId)
      .maybeSingle();
    const booking = data as {
      status: string | null;
      payment_status: string | null;
      payment_mode: string | null;
      amount_paid_eur: number | string | null;
      bonus_id?: string | null;
      coupon_id?: string | null;
      tier_id: string | null;
    } | null;
    if (
      !booking ||
      // A draft or a cancelled one is nobody's to pay; another session keeps
      // what it owes, as `redeem_gift_card` refuses it (`wrong_treatment`).
      !["pending", "confirmed"].includes(booking.status ?? "") ||
      booking.tier_id !== cardTierId ||
      !["pending", "failed"].includes(booking.payment_status ?? "pending") ||
      !["none", "full"].includes(booking.payment_mode ?? "") ||
      Number(booking.amount_paid_eur ?? 0) > 0 ||
      booking.bonus_id ||
      booking.coupon_id
    ) {
      return;
    }
    const { error } = await db
      .from("bookings")
      .update({
        payment_mode: "gift",
        payment_status: "paid",
        amount_paid_eur: 0,
        ...(booking.status === "pending" ? { status: "confirmed" } : {}),
      })
      .eq("id", bookingId)
      .eq("amount_paid_eur", 0);
    if (error) throw new Error("write");
  } catch {
    console.error(`[gifts] booking ${bookingId} was not marked as paid`);
  }
}
