import { after } from "next/server";
import { z } from "zod";
import { fetchAvailability } from "@/actions/availability";
import { fetchTierStaff } from "@/actions/tier-staff";
import { recordBookingEvent } from "@/lib/booking-events/record";
import {
  createDeskBookingCore,
  discardUnpaidDeskBooking,
} from "@/lib/bookings/desk-create";
import { writeContact } from "@/lib/contacts/write-contact";
import { giftHistoryLine } from "./admin";
import { canaryToday } from "./rules";
import { asTeam, type TeamCall, type TeamFailure } from "./team-call";

/**
 * A gift card redeemed by the team from its own page: the day and the hour are
 * chosen there, and the booking is made with them (the owner's, 2026-12-25).
 * SERVER ONLY; the door is `app/actions/gifts.ts`.
 *
 * What travels is the card, the day and the hour. The rest comes from the card
 * and the catalogue: its session type, the person who receives it, the centre,
 * and the first professional assigned to that session who is free then. Her
 * contact is linked, or made if she has none; an existing one is not changed
 * (the name on a card is the one the giver wrote).
 *
 * The booking is made waiting for its payment, and `redeem_gift_card`
 * (20261225_gift_redeem_online.sql) takes the card and confirms it in one
 * transaction, as on the website. A card that turns out not to work leaves no
 * booking behind.
 */

/** Longer than the other calls: it asks the professionals' calendars too. */
export const BOOK_DEADLINE_MS = 25_000;

const bookInput = z.strictObject({
  id: z.guid(),
  date: z.iso.date(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
});

export type BookReply =
  | { ok: true; bookingId: string }
  | {
      ok: false;
      error:
        | TeamFailure
        | "invalid"
        | "not_found"
        | "not_redeemable"
        | "already_redeemed"
        | "expired"
        /** Nobody who does this session is free then. */
        | "slot_taken";
    };

export type BookDeps = {
  recordEvent?: typeof recordBookingEvent;
  /** Tells the client, the team and the calendars once it is confirmed. */
  announce?: (bookingId: string) => Promise<void>;
  /** Runs what follows the answer without making the team wait for it. */
  later?: (work: () => Promise<void>) => void;
};

type Card = {
  code: string | null;
  status: string;
  expires_at: string | null;
  redsys_order: string | null;
  tier_id: string;
  service_id: string;
  recipient_name: string;
  recipient_email: string;
  locale: string;
};

/** What the function of the database answers, in this screen's words. */
const REFUSED: Record<string, "already_redeemed" | "expired" | "not_found"> = {
  used: "already_redeemed",
  expired: "expired",
  not_found: "not_found",
};

/** The first professional of the session, in its own order, free at that hour. */
async function whoIsFree(
  db: TeamCall["db"],
  tierId: string,
  date: string,
  time: string,
): Promise<string | null> {
  const [staff, tier] = await Promise.all([
    fetchTierStaff(tierId),
    db
      .from("service_tiers")
      .select("duration_minutes")
      .eq("id", tierId)
      .maybeSingle(),
  ]);
  const durationMinutes =
    (tier.data as { duration_minutes: number | null } | null)
      ?.duration_minutes ?? 60;
  const days = await Promise.all(
    staff.map(({ id: staffId }) =>
      fetchAvailability({
        tierId,
        staffId,
        from: date,
        to: date,
        durationMinutes,
      }),
    ),
  );
  const at = days.findIndex((free) => (free[date] ?? []).includes(time));
  return staff[at]?.id ?? null;
}

export async function bookGiftCardCore(
  accessToken: string | null,
  raw: unknown,
  deps: BookDeps = {},
): Promise<BookReply> {
  const run = await asTeam(
    accessToken,
    BOOK_DEADLINE_MS,
    "book",
    async (call): Promise<BookReply> => {
      const parsed = bookInput.safeParse(raw);
      if (!parsed.success) return { ok: false, error: "invalid" };
      const { id, date, time } = parsed.data;

      const { data, error } = await call.db
        .from("gift_cards")
        .select(
          "code, status, expires_at, redsys_order, tier_id, service_id, recipient_name, recipient_email, locale",
        )
        .eq("id", id)
        .maybeSingle();
      if (error) throw new Error("read");
      const card = data as Card | null;
      if (!card) return { ok: false, error: "not_found" };
      if (card.status === "redeemed") {
        return { ok: false, error: "already_redeemed" };
      }
      if (
        (card.status !== "paid" && card.status !== "delivered") ||
        !card.code
      ) {
        return { ok: false, error: "not_redeemable" };
      }
      if (card.expires_at && card.expires_at < canaryToday()) {
        return { ok: false, error: "expired" };
      }

      const staffId = await whoIsFree(call.db, card.tier_id, date, time);
      if (!staffId) return { ok: false, error: "slot_taken" };

      const [firstName = "", ...rest] = card.recipient_name.trim().split(/\s+/);
      const person = {
        firstName,
        lastName: rest.join(" "),
        email: card.recipient_email,
        phone: null,
      };
      const contactId = await writeContact(
        call.db,
        {
          ...person,
          language: card.locale === "en" ? "en" : "es",
          gender: null,
          newsletter: null,
          whatsappMarketing: null,
        },
        "link",
      ).catch(() => null);

      call.wrote = true;
      const made = await createDeskBookingCore(
        call.team,
        {
          serviceId: card.service_id,
          tierId: card.tier_id,
          staffId,
          date,
          time,
          location: "centro",
          locationAddress: null,
          notes: null,
          ...person,
          contactId,
          payment: { status: "pending", amountPaidEur: 0, method: null },
        },
        { waiting: true },
      );
      if (!made.ok) {
        return {
          ok: false,
          error: made.error === "slot_taken" ? "slot_taken" : "failed",
        };
      }
      const { bookingId } = made;

      const { data: answer, error: refused } = await call.db.rpc(
        "redeem_gift_card",
        { p_code: card.code, p_booking_id: bookingId },
      );
      if (refused || answer !== "ok") {
        if (refused) {
          console.error(
            `[gifts] redeem_gift_card failed for booking ${bookingId}:`,
            (refused as { code?: string }).code ?? "no code",
          );
        }
        // Only while it still waits: one the function did confirm stays.
        await discardUnpaidDeskBooking(bookingId);
        return { ok: false, error: REFUSED[String(answer)] ?? "failed" };
      }

      const { userId, role } = call.team;
      (deps.later ?? after)(async () => {
        try {
          const record = deps.recordEvent ?? recordBookingEvent;
          const line = {
            bookingId,
            channel: "system",
            actorId: userId,
            actorRole: role === "admin" ? "admin" : "staff",
          } as const;
          await record({
            ...line,
            event: "created",
            summary: "Reserva creada",
          });
          await record({
            ...line,
            event: "edited",
            summary: `${giftHistoryLine("canjeada", card.redsys_order)} · reserva pagada`,
            payload: { giftCardId: id },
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
      return { ok: true, bookingId };
    },
  );
  return run.done ? run.value : { ok: false, error: run.error };
}
