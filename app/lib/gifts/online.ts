import { after } from "next/server";
import { z } from "zod";
import { getAdminClient } from "@/lib/insforge-admin";
import {
  createRateLimiter,
  type RateLimiter,
} from "@/lib/campaigns/rate-limit";
import { holdsClaim } from "@/lib/bookings/draft-claim";
import type { Visitor } from "@/lib/bookings/visitor";
import { recordBookingEvent } from "@/lib/booking-events/record";
import { callerKey } from "@/lib/coupons/preview";
import { giftHistoryLine } from "./admin";
import { canaryToday } from "./rules";
import { readGiftCode } from "./redeem-link";

/**
 * A gift card redeemed by the person who holds it, on the payment step of the
 * website's booking form. SERVER ONLY, and not a `"use server"` module: the
 * door is `app/actions/gift-redeem.ts`, and what a test stands in for must not
 * be reachable from a browser.
 *
 * Public on purpose, like the form: she has no session, and the code is what
 * entitles her. What bounds it: a strict input; one brake per caller, shared
 * by both calls (a code is one of 31^8, so this only stops a loop); and, to
 * redeem, the browser's own claim on the booking, as for its payment.
 *
 * `check` writes nothing and is a courtesy: `redeem_gift_card`
 * (20261225_gift_redeem_online.sql) decides again, and takes the card and
 * confirms the booking in one transaction.
 *
 * Never logs a code or a name, never throws.
 */

export type GiftRefusal =
  "not_found" | "used" | "expired" | "wrong_treatment" | "rate_limited";

export type GiftCheckReply =
  | { ok: true; code: string }
  /** `treatment`: what the card is for, only when it is for another one. */
  | { ok: false; error: GiftRefusal; treatment?: string }
  | { ok: false; error: "failed" };

export type GiftRedeemReply =
  { ok: true } | { ok: false; error: GiftRefusal | "not_open" | "failed" };

export const GIFT_REDEEM_LIMIT = { max: 20, windowMs: 10 * 60_000 } as const;

const code = z.string().max(64);
const checkInput = z.strictObject({ code, tierId: z.guid() });
const redeemInput = z.strictObject({ code, bookingId: z.guid() });

type Db = ReturnType<typeof getAdminClient>["database"];

export type GiftOnlineDeps = {
  visitor: Visitor;
  db?: Db;
  brake?: RateLimiter;
  now?: Date;
  recordEvent?: typeof recordBookingEvent;
  /** Tells the client, the team and the calendars once it is confirmed. */
  announce?: (bookingId: string) => Promise<void>;
  /** Runs what follows the answer without making her wait for it. */
  later?: (work: () => Promise<void>) => void;
};

const sharedBrake = createRateLimiter(GIFT_REDEEM_LIMIT);

/** A caller nobody can tell apart is not braked: she would share it with all. */
function allowed(deps: GiftOnlineDeps): boolean {
  const key = callerKey(deps.visitor.ip);
  return key === null || (deps.brake ?? sharedBrake).take(key);
}

export async function checkGiftCardCore(
  raw: unknown,
  deps: GiftOnlineDeps,
): Promise<GiftCheckReply> {
  try {
    if (!allowed(deps)) return { ok: false, error: "rate_limited" };
    const input = checkInput.safeParse(raw);
    const wanted = input.success ? readGiftCode(input.data.code) : null;
    if (!input.success || !wanted) return { ok: false, error: "not_found" };

    const { data, error } = await (deps.db ?? getAdminClient().database)
      .from("gift_cards")
      .select("status, expires_at, tier_id, treatment_name")
      .eq("code", wanted)
      .maybeSingle();
    if (error) return { ok: false, error: "failed" };
    const card = data as {
      status: string;
      expires_at: string | null;
      tier_id: string;
      treatment_name: string;
    } | null;
    if (card?.status === "redeemed") return { ok: false, error: "used" };
    if (!card || (card.status !== "paid" && card.status !== "delivered")) {
      return { ok: false, error: "not_found" };
    }
    if (card.expires_at && card.expires_at < canaryToday(deps.now)) {
      return { ok: false, error: "expired" };
    }
    if (card.tier_id !== input.data.tierId) {
      return {
        ok: false,
        error: "wrong_treatment",
        treatment: card.treatment_name,
      };
    }
    return { ok: true, code: wanted };
  } catch {
    console.error("[gifts] a card could not be checked");
    return { ok: false, error: "failed" };
  }
}

const REFUSED = new Set([
  "not_found",
  "used",
  "expired",
  "wrong_treatment",
  "not_open",
]);

export async function redeemGiftCardOnlineCore(
  raw: unknown,
  deps: GiftOnlineDeps,
): Promise<GiftRedeemReply> {
  try {
    if (!allowed(deps)) return { ok: false, error: "rate_limited" };
    const input = redeemInput.safeParse(raw);
    const wanted = input.success ? readGiftCode(input.data.code) : null;
    if (!input.success || !wanted) return { ok: false, error: "not_found" };
    const { bookingId } = input.data;
    if (!holdsClaim(deps.visitor.claims, bookingId)) {
      return { ok: false, error: "not_open" };
    }

    const db = deps.db ?? getAdminClient().database;
    const { data, error } = await db.rpc("redeem_gift_card", {
      p_code: wanted,
      p_booking_id: bookingId,
    });
    if (error) {
      console.error(
        `[gifts] redeem_gift_card failed for booking ${bookingId}:`,
        (error as { code?: string }).code ?? "no code",
      );
      return { ok: false, error: "failed" };
    }
    // The first press did it and its answer was lost: nothing is told twice.
    if (data === "already") return { ok: true };
    if (data !== "ok") {
      return {
        ok: false,
        error: REFUSED.has(data as string)
          ? (data as GiftRefusal | "not_open")
          : "failed",
      };
    }

    (deps.later ?? after)(async () => {
      try {
        const { data: card } = await db
          .from("gift_cards")
          .select("id, redsys_order")
          .eq("redeemed_booking_id", bookingId)
          .maybeSingle();
        const row = card as { id: string; redsys_order: string } | null;
        await (deps.recordEvent ?? recordBookingEvent)({
          bookingId,
          channel: "system",
          event: "edited",
          actorRole: "anonymous",
          summary: `${giftHistoryLine("canjeada", row?.redsys_order ?? null)} · reserva pagada`,
          payload: { giftCardId: row?.id ?? null },
        });
        const announce =
          deps.announce ??
          (await import("@/services/booking-payments.service"))
            .announceGiftBooking;
        await announce(bookingId);
      } catch {
        console.error(`[gifts] booking ${bookingId} was not announced`);
      }
    });
    return { ok: true };
  } catch {
    console.error("[gifts] a card could not be redeemed");
    return { ok: false, error: "failed" };
  }
}
