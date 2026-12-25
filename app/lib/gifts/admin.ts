import { z } from "zod";
import { bookingAccess } from "@/lib/bookings/booking-access";
import { recordBookingEvent } from "@/lib/booking-events/record";
import { createRateLimiter } from "@/lib/campaigns/rate-limit";
import { selectInChunks } from "@/lib/chunk-ids";
import { giftValueCents } from "@/lib/gifts/change-rules";
import { readGiftChanges } from "@/lib/gifts/changes";
import { isResendable, readGift, resendCard } from "@/lib/gifts/delivery";
import type { GiftDeskMethod } from "@/lib/gifts/desk-schema";
import { canaryToday, giftSearchOf } from "@/lib/gifts/rules";
import { giftPurchaseSchema } from "@/lib/gifts/schema";
import { payBookingWithCard } from "@/lib/gifts/settle";
import { asTeam, type TeamCall, type TeamFailure } from "@/lib/gifts/team-call";

/**
 * What the team does with gift cards in the dashboard: see them (and find one
 * by its code or bank order), open one, mark it redeemed, cancel it (the 14-day
 * withdrawal), put a redeemed one back (its session was cancelled in time),
 * edit what is written on it, and send it again. Admin and staff only
 * (`asTeam`), decided on the server in every call. The thin Server Actions are in
 * `app/actions/gifts.ts`; this is the logic, so a test can run it.
 *
 * SERVER ONLY. THE ONLY WRITER of `gift_cards` besides the checkout, the
 * Redsys webhook's handler, the delivery and the desk's creation (`desk.ts`;
 * a guard test lists them). There is
 * NO DELETE: a card that was sold is history, and the table grants none.
 *
 * Nothing here logs a name, an address, a dedication or a code.
 */

const CALL_DEADLINE_MS = 8_000;
/** A send waits on Resend: a little longer than a read. */
const SEND_DEADLINE_MS = 15_000;
/** The list stops here, newest first, and says so. */
const LIST_CAP = 500;

// ── The list ──────────────────────────────────────────────────────────────

export type GiftCardView = {
  id: string;
  code: string | null;
  status: string;
  treatmentName: string;
  minutes: number;
  senderName: string;
  senderEmail: string;
  recipientName: string;
  recipientEmail: string;
  locale: "es" | "en";
  /**
   * The bank's order number: the one thing to match a card against the Redsys
   * portal by hand (a card still `pending` long after its purchase may be a
   * payment the webhook never recorded). Not personal data.
   */
  redsysOrder: string;
  /** How it was paid at the centre; null for a card paid online. */
  paidMethod: GiftDeskMethod | null;
  /** The Canary day it is to be delivered; null is right after the payment. */
  deliverOn: string | null;
  /** The last day it works (Canary, inclusive). */
  expiresOn: string | null;
  paidAt: string | null;
  deliveredAt: string | null;
  redeemedAt: string | null;
  priceCents: number;
  amountPaidCents: number | null;
  /** The bank collected another amount than the price: the office checks. */
  paymentFlag: "amount_mismatch" | "amount_unreadable" | null;
  /**
   * The card was claimed for sending and never marked delivered: a send whose
   * fate is unknown, or one that stopped half-way. NOTHING sends it again by
   * itself (a duplicate is worse than a late card): the team checks and uses
   * «Reenviar».
   */
  stuck: boolean;
  /** The sender's receipt has not gone out yet. */
  receiptPending: boolean;
  /** Paid, not redeemed, and past its last day. */
  expired: boolean;
  /**
   * Whether «Reenviar» may send it now: already delivered, or paid and its
   * day has come; never one set for a later day, never one past its last day
   * (`isResendable`, the rule `resendCard` applies again on the server).
   */
  resendable: boolean;
  /**
   * For a REDEEMED card linked to a booking: `cancelled` when that booking
   * has been cancelled since, so the team checks whether to put the card back
   * («Reponer», by the 24-hour rule of Terms 3.2, which is the team's call:
   * nothing puts it back by itself, owner's decision of 2026-12-09);
   * `unreadable` when the booking could not be read (said, never guessed).
   * Null otherwise: not redeemed, no booking linked, or the booking stands.
   */
  redeemedBooking: "cancelled" | "unreadable" | null;
};

export type GiftListReply =
  | {
      ok: true;
      cards: GiftCardView[];
      /** Cards beyond the cap, which the list does not show. */
      truncated: boolean;
      /** Orders never paid (`pending`, `failed`), left out unless asked for. */
      hiddenUnpaid: number;
    }
  | { ok: false; error: TeamFailure | "invalid" };

const listInput = z.strictObject({
  includeUnpaid: z.boolean().optional(),
  /**
   * A card's code or its bank order, matched exactly after trimming and
   * upper-casing (`giftSearchOf`): the way to reach a card older than the
   * newest `LIST_CAP`. Anything else is `invalid`.
   */
  query: z.string().max(64).optional(),
});

type Row = {
  id: string;
  code: string | null;
  status: string;
  treatment_name: string;
  treatment_minutes: number;
  price_cents: number;
  sender_name: string;
  sender_email: string;
  recipient_name: string;
  recipient_email: string;
  locale: "es" | "en";
  redsys_order: string;
  deliver_on: string | null;
  expires_at: string | null;
  paid_at: string | null;
  delivered_at: string | null;
  redeemed_at: string | null;
  amount_paid_cents: number | null;
  payment_flag: GiftCardView["paymentFlag"];
  receipt_claimed_at: string | null;
  delivery_claimed_at: string | null;
  redeemed_booking_id: string | null;
  paid_method: GiftDeskMethod | null;
};

const LIST_FIELDS =
  "id, code, status, treatment_name, treatment_minutes, price_cents, sender_name, sender_email, recipient_name, recipient_email, locale, redsys_order, deliver_on, expires_at, paid_at, delivered_at, redeemed_at, amount_paid_cents, payment_flag, receipt_claimed_at, delivery_claimed_at, redeemed_booking_id, paid_method";

const DETAIL_FIELDS = `${LIST_FIELDS}, message, created_at, tier_id`;

const PAID_STATES = ["paid", "delivered", "redeemed"];

/**
 * One row as the screen gets it (what is derived is decided here, once).
 * `bookingStatus` is the status of the booking a redeemed card is linked to,
 * as read; `undefined` when it was not read or is gone, `null` when the read
 * failed.
 */
export function toGiftView(
  row: Row,
  now: Date,
  bookingStatus?: string | null,
): GiftCardView {
  const today = canaryToday(now);
  const linked = row.status === "redeemed" && row.redeemed_booking_id !== null;
  return {
    id: row.id,
    code: row.code,
    status: row.status,
    treatmentName: row.treatment_name,
    minutes: row.treatment_minutes,
    senderName: row.sender_name,
    senderEmail: row.sender_email,
    recipientName: row.recipient_name,
    recipientEmail: row.recipient_email,
    locale: row.locale,
    redsysOrder: row.redsys_order,
    paidMethod: row.paid_method ?? null,
    deliverOn: row.deliver_on,
    expiresOn: row.expires_at,
    paidAt: row.paid_at,
    deliveredAt: row.delivered_at,
    redeemedAt: row.redeemed_at,
    priceCents: row.price_cents,
    amountPaidCents: row.amount_paid_cents,
    paymentFlag: row.payment_flag,
    stuck:
      row.status === "paid" &&
      row.delivery_claimed_at !== null &&
      row.delivered_at === null,
    receiptPending:
      PAID_STATES.includes(row.status) && row.receipt_claimed_at === null,
    expired:
      (row.status === "paid" || row.status === "delivered") &&
      row.expires_at !== null &&
      row.expires_at < today,
    resendable: isResendable(row, now),
    redeemedBooking: !linked
      ? null
      : bookingStatus === null
        ? "unreadable"
        : bookingStatus === "cancelled"
          ? "cancelled"
          : null,
  };
}

/**
 * The status of the booking each REDEEMED card on the page was used for, by
 * the booking's id, or null when that read failed (the list still shows, and
 * the cards say the booking could not be checked). Only the id and the status
 * are read; a hundred ids a request (`selectInChunks`: the ids travel in the
 * address). A card whose booking is gone has its link cleared by the database
 * (ON DELETE SET NULL), so it is not asked for.
 */
async function readLinkedBookings(
  db: TeamCall["db"],
  rows: Row[],
): Promise<Map<string, string> | null> {
  const ids = rows
    .filter((row) => row.status === "redeemed" && row.redeemed_booking_id)
    .map((row) => row.redeemed_booking_id as string);
  const statuses = new Map<string, string>();
  if (ids.length === 0) return statuses;
  try {
    const { data, error } = await selectInChunks(ids, (chunk) =>
      db.from("bookings").select("id, status").in("id", chunk),
    );
    if (error || !Array.isArray(data)) {
      console.error(
        "[gifts] list: the redeemed cards' bookings could not be read",
      );
      return null;
    }
    for (const booking of data as { id: string; status: string }[]) {
      statuses.set(booking.id, String(booking.status));
    }
    return statuses;
  } catch {
    console.error(
      "[gifts] list: the redeemed cards' bookings could not be read",
    );
    return null;
  }
}

/**
 * The cards, newest first. Unpaid orders are left out unless `includeUnpaid`.
 * With a `query` (a code or a bank order, exact), only the card that has it,
 * whatever its state and however old: the list itself stops at `LIST_CAP`.
 * The input is judged after the role (an outsider is `forbidden`, never told
 * the input was wrong).
 */
export async function listGiftCardsCore(
  accessToken: string | null,
  input: unknown = {},
): Promise<GiftListReply> {
  const run = await asTeam(
    accessToken,
    CALL_DEADLINE_MS,
    "list",
    async ({ db }): Promise<GiftListReply> => {
      const parsed = listInput.safeParse(input ?? {});
      if (!parsed.success) return { ok: false, error: "invalid" };
      const includeUnpaid = parsed.data.includeUnpaid === true;
      const search =
        parsed.data.query === undefined
          ? null
          : giftSearchOf(parsed.data.query);
      if (parsed.data.query !== undefined && search === null) {
        return { ok: false, error: "invalid" };
      }

      const query = db.from("gift_cards").select(LIST_FIELDS);
      const read = await (
        search !== null
          ? "code" in search
            ? query.eq("code", search.code)
            : query.eq("redsys_order", search.order)
          : includeUnpaid
            ? query
            : query.in("status", [...PAID_STATES, "cancelled"])
      )
        .order("created_at", { ascending: false })
        .limit(LIST_CAP + 1);
      if (read.error || !Array.isArray(read.data)) throw new Error("read");

      const hidden =
        includeUnpaid || search !== null
          ? { data: [], error: null }
          : await db
              .from("gift_cards")
              .select("id")
              .in("status", ["pending", "failed"])
              .limit(1000);
      if (hidden.error) throw new Error("read");

      const rows = (read.data as Row[]).slice(0, LIST_CAP + 1);
      const shown = rows.slice(0, LIST_CAP);
      const bookingStatus = await readLinkedBookings(db, shown);
      const now = new Date();
      return {
        ok: true,
        cards: shown.map((row) =>
          toGiftView(
            row,
            now,
            bookingStatus === null
              ? null
              : row.redeemed_booking_id
                ? bookingStatus.get(row.redeemed_booking_id)
                : undefined,
          ),
        ),
        truncated: rows.length > LIST_CAP,
        hiddenUnpaid: ((hidden.data ?? []) as unknown[]).length,
      };
    },
  );
  return run.done ? run.value : { ok: false, error: run.error };
}

// ── One card ──────────────────────────────────────────────────────────────

/** A card as its own page gets it: the list's view and what only the page shows. */
export type GiftCardDetail = GiftCardView & {
  /** The dedication, which the list never carries. */
  message: string | null;
  createdAt: string | null;
  /** Its session type, whose free hours the page offers. */
  tierId: string;
  /** The booking a redeemed card was used for, when one was said. */
  redeemedBookingId: string | null;
  /** What it is worth: its price and the differences paid since. */
  valueCents: number;
  /** The differences paid at the centre for dearer treatments, oldest first. */
  extras: { cents: number; method: GiftDeskMethod }[];
  /** Paid and nobody has begun to send it: its delivery day may still change. */
  deliverOnEditable: boolean;
};

export type GiftCardReply =
  | { ok: true; card: GiftCardDetail }
  | { ok: false; error: TeamFailure | "not_found" };

const cardInput = z.strictObject({ id: z.guid() });

/**
 * One card by its id, whatever its state. A text that is no id is `not_found`
 * like an id nobody has: it is an address somebody typed.
 */
export async function getGiftCardCore(
  accessToken: string | null,
  input: unknown,
): Promise<GiftCardReply> {
  const run = await asTeam(
    accessToken,
    CALL_DEADLINE_MS,
    "card",
    async ({ db }): Promise<GiftCardReply> => {
      const parsed = cardInput.safeParse(input);
      if (!parsed.success) return { ok: false, error: "not_found" };

      const { data, error } = await db
        .from("gift_cards")
        .select(DETAIL_FIELDS)
        .eq("id", parsed.data.id)
        .maybeSingle();
      if (error) throw new Error("read");
      if (!data) return { ok: false, error: "not_found" };
      const row = data as unknown as Row & {
        message: string | null;
        created_at: string | null;
        tier_id: string;
      };
      const [statuses, changes] = await Promise.all([
        readLinkedBookings(db, [row]),
        readGiftChanges(db, [row.id]),
      ]);
      return {
        ok: true,
        card: {
          ...toGiftView(
            row,
            new Date(),
            statuses === null
              ? null
              : row.redeemed_booking_id
                ? statuses.get(row.redeemed_booking_id)
                : undefined,
          ),
          message: row.message ?? null,
          createdAt: row.created_at ?? null,
          tierId: row.tier_id,
          redeemedBookingId: row.redeemed_booking_id ?? null,
          valueCents: giftValueCents(row.price_cents, changes),
          extras: changes.flatMap(
            ({ extra_cents: cents, paid_method: method }) =>
              method ? [{ cents, method }] : [],
          ),
          deliverOnEditable:
            row.status === "paid" &&
            (row.delivery_claimed_at ?? null) === null &&
            (row.delivered_at ?? null) === null,
        },
      };
    },
  );
  return run.done ? run.value : { ok: false, error: run.error };
}

/**
 * The line a booking's history gets when a card is redeemed for it or put
 * back. NEVER THE CARD'S CODE: the code is what entitles its holder to a
 * session (a card put back is live again), and the history is read by whoever
 * may see the booking, a partner included. It names the card by the bank's
 * order instead, the number the gifts list shows under each code (not personal
 * data, and worth nothing to redeem); the card's id travels in the payload.
 */
export function giftHistoryLine(
  what: "canjeada" | "repuesta" | "no repuesta",
  order: string | null,
): string {
  return `Tarjeta regalo ${what}${order ? ` (pedido ${order})` : ""}`;
}

// ── Redeeming ─────────────────────────────────────────────────────────────

const redeemInput = z.strictObject({
  id: z.guid(),
  /** The booking the team made for the card, if they say. */
  bookingId: z.guid().nullable().optional(),
});

export type RedeemReply =
  | { ok: true }
  | {
      ok: false;
      error:
        | TeamFailure
        | "invalid"
        | "not_found"
        | "not_redeemable"
        | "already_redeemed"
        | "expired"
        | "booking_not_found";
    };

/**
 * Marks a card redeemed, once, in ONE conditional update (a card that is still
 * `paid` or `delivered`), with its time written in the same statement because
 * the table's CHECK demands it. Refuses a card that is not paid, that was
 * already redeemed, or whose last day has passed (decision, 2026-12-07: an
 * expired card is not redeemed here; the owner has not said whether reception
 * may honour one, and one line below is where an override would go).
 *
 * `bookingId` is optional: the team has made the booking at the desk («Nueva
 * reserva») and says which. It must exist and be one this person may act on
 * (`bookingAccess`), and the booking's history gets one line. A booking that
 * has taken nothing (no money, bonus or coupon) is then paid with the card:
 * 0 € collected and nothing owed, so the money counts once, in the card's sale
 * (the owner's, 2026-12-25). Any other is left as it is.
 */
export async function redeemGiftCardCore(
  accessToken: string | null,
  input: unknown,
): Promise<RedeemReply> {
  const run = await asTeam(
    accessToken,
    CALL_DEADLINE_MS,
    "redeem",
    async (call): Promise<RedeemReply> => {
      const parsed = redeemInput.safeParse(input);
      if (!parsed.success) return { ok: false, error: "invalid" };
      const { id, bookingId } = parsed.data;

      const { data, error } = await call.db
        .from("gift_cards")
        .select("id, status, expires_at, redsys_order, tier_id")
        .eq("id", id)
        .maybeSingle();
      if (error) throw new Error("read");
      const card = data as {
        id: string;
        status: string;
        expires_at: string | null;
        redsys_order: string | null;
        tier_id: string;
      } | null;
      if (!card) return { ok: false, error: "not_found" };
      if (card.status === "redeemed") {
        return { ok: false, error: "already_redeemed" };
      }
      if (card.status !== "paid" && card.status !== "delivered") {
        return { ok: false, error: "not_redeemable" };
      }
      if (card.expires_at && card.expires_at < canaryToday()) {
        return { ok: false, error: "expired" };
      }

      if (bookingId) {
        const access = await bookingAccess(call.team, bookingId);
        if (!access.ok) {
          return {
            ok: false,
            error:
              access.error === "not_found"
                ? "booking_not_found"
                : access.error === "forbidden"
                  ? "forbidden"
                  : access.error === "invalid"
                    ? "invalid"
                    : "failed",
          };
        }
      }

      call.wrote = true;
      const now = new Date().toISOString();
      const { data: taken, error: writeError } = await call.db
        .from("gift_cards")
        .update({
          status: "redeemed",
          redeemed_at: now,
          redeemed_booking_id: bookingId ?? null,
          updated_at: now,
        })
        .eq("id", id)
        .in("status", ["paid", "delivered"])
        .select("id");
      if (writeError) throw new Error("write");
      // Somebody redeemed it between the read and the write.
      if (((taken ?? []) as unknown[]).length === 0) {
        return { ok: false, error: "already_redeemed" };
      }

      if (bookingId) {
        await payBookingWithCard(bookingId, card.tier_id);
        // Never throws: a history line that fails is not worth undoing a
        // redemption for.
        await recordBookingEvent({
          bookingId,
          channel: "system",
          event: "edited",
          actorId: call.team.userId,
          actorRole: call.team.role === "admin" ? "admin" : "staff",
          summary: giftHistoryLine("canjeada", card.redsys_order),
          payload: { giftCardId: id },
        });
      }
      return { ok: true };
    },
  );
  return run.done ? run.value : { ok: false, error: run.error };
}

// ── Cancelling (the withdrawal) ───────────────────────────────────────────

const cancelInput = z.strictObject({ id: z.guid() });

export type CancelReply =
  | { ok: true }
  | {
      ok: false;
      error:
        | TeamFailure
        | "invalid"
        | "not_found"
        | "not_cancellable"
        | "already_cancelled"
        | "already_redeemed";
    };

/** Why a card in this state cannot be cancelled (never for `paid` or `delivered`). */
function whyNotCancellable(status: string): CancelReply & { ok: false } {
  if (status === "cancelled") return { ok: false, error: "already_cancelled" };
  if (status === "redeemed") return { ok: false, error: "already_redeemed" };
  return { ok: false, error: "not_cancellable" };
}

/**
 * Cancels a card that was paid and not redeemed: the buyer withdrew within the
 * 14 days (Terms 3.6) or the team decides it for another reason. ONE
 * conditional update (a card that is still `paid` or `delivered`), so a card
 * redeemed a moment earlier is never cancelled over the session it paid for,
 * and two clicks cancel it once. A cancelled card is never delivered, sent
 * again or redeemed (those only take `paid` and `delivered`).
 *
 * THE MONEY IS NOT TOUCHED HERE: nothing refunds by itself (`createRefund` of
 * the bank's provider throws); the team returns the amount in the Redsys
 * portal, under the order the list shows, and the screen says so (a card paid
 * at the centre, `paidMethod`, is returned at the centre). The 14 days
 * are not enforced: past them the team may still have a reason, and the
 * screen warns.
 */
export async function cancelGiftCardCore(
  accessToken: string | null,
  input: unknown,
): Promise<CancelReply> {
  const run = await asTeam(
    accessToken,
    CALL_DEADLINE_MS,
    "cancel",
    async (call): Promise<CancelReply> => {
      const parsed = cancelInput.safeParse(input);
      if (!parsed.success) return { ok: false, error: "invalid" };
      const { id } = parsed.data;

      const read = await readStatus(call.db, id);
      if (read === "gone") return { ok: false, error: "not_found" };
      if (read !== "paid" && read !== "delivered") {
        return whyNotCancellable(read);
      }

      call.wrote = true;
      const { data: taken, error: writeError } = await call.db
        .from("gift_cards")
        .update({ status: "cancelled", updated_at: new Date().toISOString() })
        .eq("id", id)
        .in("status", ["paid", "delivered"])
        .select("id");
      if (writeError) throw new Error("write");
      if (((taken ?? []) as unknown[]).length === 0) {
        // Changed between the read and the write: say what it is now.
        const now = await readStatus(call.db, id);
        return now === "gone"
          ? { ok: false, error: "not_found" }
          : whyNotCancellable(now);
      }
      return { ok: true };
    },
  );
  return run.done ? run.value : { ok: false, error: run.error };
}

/** A card's status, or `gone` when there is no such card. Throws on a failed read. */
async function readStatus(
  db: TeamCall["db"],
  id: string,
): Promise<string | "gone"> {
  const { data, error } = await db
    .from("gift_cards")
    .select("status")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error("read");
  return data ? String((data as { status: string }).status) : "gone";
}

// ── Putting a redeemed card back ──────────────────────────────────────────

const restoreInput = z.strictObject({ id: z.guid() });

export type RestoreReply =
  | { ok: true }
  | {
      ok: false;
      error:
        | TeamFailure
        | "invalid"
        | "not_found"
        | "not_redeemed"
        | "expired"
        | "booking_active";
    };

/**
 * Puts a redeemed card back, so it can be redeemed again: the session it paid
 * for was cancelled at least 24 hours ahead (Terms 3.6 and 3.2). Whether that
 * was in time is the TEAM'S call, as «Devolver la sesión al bono» is for a
 * voucher: the screen states the rule and asks first. What the code holds is:
 *
 *  - only a card that is `redeemed` (one conditional update: a card put back a
 *    moment earlier, or never redeemed, is `not_redeemed`);
 *  - never past its last day (the Terms promise "within its validity period":
 *    an expired card would come back unusable);
 *  - never while the booking made for it still stands: the card was linked to
 *    a booking at the desk, and putting it back while that booking is not
 *    cancelled would let one card pay two sessions. A booking that is gone
 *    (the link is cleared with it) or was never recorded is the team's word.
 *
 * It goes back to `delivered` when it had been sent, else `paid`, with the
 * redemption's time and booking cleared (the table's CHECK only asks for a
 * time while the card IS redeemed). A linked booking gets one history line.
 */
export async function restoreGiftCardCore(
  accessToken: string | null,
  input: unknown,
): Promise<RestoreReply> {
  const run = await asTeam(
    accessToken,
    CALL_DEADLINE_MS,
    "restore",
    async (call): Promise<RestoreReply> => {
      const parsed = restoreInput.safeParse(input);
      if (!parsed.success) return { ok: false, error: "invalid" };
      const { id } = parsed.data;

      const { data, error } = await call.db
        .from("gift_cards")
        .select(
          "id, status, expires_at, delivered_at, redeemed_booking_id, redsys_order",
        )
        .eq("id", id)
        .maybeSingle();
      if (error) throw new Error("read");
      const card = data as {
        id: string;
        status: string;
        expires_at: string | null;
        delivered_at: string | null;
        redeemed_booking_id: string | null;
        redsys_order: string | null;
      } | null;
      if (!card) return { ok: false, error: "not_found" };
      const linkedBooking = card.redeemed_booking_id;
      const order = card.redsys_order;
      const wasSent = card.delivered_at !== null;
      if (card.status !== "redeemed") {
        return { ok: false, error: "not_redeemed" };
      }
      if (card.expires_at && card.expires_at < canaryToday()) {
        return { ok: false, error: "expired" };
      }

      if (linkedBooking) {
        const booking = await call.db
          .from("bookings")
          .select("status")
          .eq("id", linkedBooking)
          .maybeSingle();
        if (booking.error) throw new Error("read");
        const status = (booking.data as { status: string } | null)?.status;
        if (status !== undefined && status !== "cancelled") {
          return { ok: false, error: "booking_active" };
        }
      }

      call.wrote = true;
      const { data: taken, error: writeError } = await call.db
        .from("gift_cards")
        .update({
          status: wasSent ? "delivered" : "paid",
          redeemed_at: null,
          redeemed_booking_id: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", id)
        .eq("status", "redeemed")
        .select("id");
      if (writeError) throw new Error("write");
      if (((taken ?? []) as unknown[]).length === 0) {
        // Put back (or changed) between the read and the write.
        return { ok: false, error: "not_redeemed" };
      }

      if (linkedBooking) {
        // Never throws: a history line that fails is not worth undoing this for.
        await recordBookingEvent({
          bookingId: linkedBooking,
          channel: "system",
          event: "edited",
          actorId: call.team.userId,
          actorRole: call.team.role === "admin" ? "admin" : "staff",
          summary: giftHistoryLine("repuesta", order),
          payload: { giftCardId: id },
        });
      }
      return { ok: true };
    },
  );
  return run.done ? run.value : { ok: false, error: run.error };
}

// ── Sending a card again ──────────────────────────────────────────────────

const resendInput = z.strictObject({ id: z.guid() });

export type ResendReply =
  | { ok: true }
  | {
      ok: false;
      error:
        | TeamFailure
        | "invalid"
        | "not_found"
        | "not_sendable"
        | "expired"
        | "scheduled"
        | "in_progress"
        | "rate_limited";
    };

/** Per member of the team: a brake on a stuck button, in memory. */
const resendBrake = createRateLimiter({ max: 10, windowMs: 10 * 60_000 });

/**
 * Sends the recipient's card again, to the address on the card: the same
 * email as the first time (no price), with the team never BCC'd (the code is
 * worth a session). Only a card that is due (already delivered, or paid and
 * its day has come): one set for a later day is `scheduled` and goes by
 * itself, one past its last day is `expired`. It takes the same claim the cron
 * takes (`resendCard`), so a press while the cron sends that card is
 * `in_progress` and sends nothing. Marks the card delivered if it was not.
 * Ten a member of the team in ten minutes.
 */
export async function resendGiftCardCore(
  accessToken: string | null,
  input: unknown,
): Promise<ResendReply> {
  const run = await asTeam(
    accessToken,
    SEND_DEADLINE_MS,
    "resend",
    async (call): Promise<ResendReply> => {
      const parsed = resendInput.safeParse(input);
      if (!parsed.success) return { ok: false, error: "invalid" };
      // After the role check (a stranger cannot spend anybody's turn).
      if (!resendBrake.take(call.team.userId)) {
        return { ok: false, error: "rate_limited" };
      }
      const row = await readGift(call.db, parsed.data.id);
      if (!row) return { ok: false, error: "not_found" };
      call.wrote = true;
      const outcome = await resendCard(call.db, row);
      return outcome === "sent" ? { ok: true } : { ok: false, error: outcome };
    },
  );
  return run.done ? run.value : { ok: false, error: run.error };
}

// ── Editing a card ────────────────────────────────────────────────────────

const fields = giftPurchaseSchema.shape;

/**
 * What the team may change: who it is for and from, the address it goes to,
 * the dedication and, while nobody has begun to send it, its day. The fields of
 * a purchase, judged by the purchase's own rules; never what it gives, its
 * price, its code, its expiry or the sender's address.
 */
const updateInput = z.strictObject({
  id: z.guid(),
  recipientName: fields.recipientName,
  recipientEmail: fields.recipientEmail,
  senderName: fields.senderName,
  /** Empty is none. */
  message: fields.message.unwrap(),
  /**
   * Sent ONLY when it changes: the purchase's rule refuses a day gone by, and
   * an old card must still be editable.
   */
  deliverOn: fields.deliverOn.optional(),
});

export type UpdateReply =
  | { ok: true }
  | {
      ok: false;
      error:
        | TeamFailure
        | "invalid"
        | "not_found"
        /** Redeemed, cancelled or never paid: the card goes to nobody now. */
        | "not_editable"
        /** Past its last day. */
        | "expired"
        /** The card is sent, or being sent: its day is history. */
        | "day_locked";
    };

/** The states a card may still be edited in: a card that still works. */
const EDITABLE = ["paid", "delivered"];

/**
 * Edits a card that is paid or delivered and not past its last day: never one
 * redeemed, cancelled, unpaid or expired. ONE conditional update (still in
 * those states, still valid today), so a card redeemed or cancelled a moment
 * earlier is not touched. A new delivery day asks, in that same statement, that
 * the card is still unsent and unclaimed: the cron may be sending it. The
 * delivery stamps are never written, so nothing is sent again by itself; a card
 * already sent shows the changes when «Reenviar» is pressed.
 *
 * THE AUDIT LINE NAMES NOBODY: the table has no history of its own (a
 * migration if the owner wants one), so the trace is one server log line with
 * the card's id and the team member's id, and `updated_at`. What is written on
 * a card is two people's: it is never logged, old or new.
 */
export async function updateGiftCardCore(
  accessToken: string | null,
  input: unknown,
): Promise<UpdateReply> {
  const run = await asTeam(
    accessToken,
    CALL_DEADLINE_MS,
    "update",
    async (call): Promise<UpdateReply> => {
      const parsed = updateInput.safeParse(input);
      if (!parsed.success) return { ok: false, error: "invalid" };
      const edit = parsed.data;
      const { id, deliverOn } = edit;
      const newDay = deliverOn !== undefined;
      const today = canaryToday();

      const { data, error } = await call.db
        .from("gift_cards")
        .select("status, expires_at, delivery_claimed_at, delivered_at")
        .eq("id", id)
        .maybeSingle();
      if (error) throw new Error("read");
      const card = data as {
        status: string;
        expires_at: string | null;
        delivery_claimed_at: string | null;
        delivered_at: string | null;
      } | null;
      if (!card) return { ok: false, error: "not_found" };
      if (!EDITABLE.includes(card.status)) {
        return { ok: false, error: "not_editable" };
      }
      if (card.expires_at === null || card.expires_at < today) {
        return { ok: false, error: "expired" };
      }
      if (newDay) {
        if (
          card.status !== "paid" ||
          (card.delivery_claimed_at ?? null) !== null ||
          (card.delivered_at ?? null) !== null
        ) {
          return { ok: false, error: "day_locked" };
        }
        // Never a day on which the card no longer works.
        if (deliverOn !== null && deliverOn > card.expires_at) {
          return { ok: false, error: "invalid" };
        }
      }

      call.wrote = true;
      const update = call.db
        .from("gift_cards")
        .update({
          recipient_name: edit.recipientName,
          recipient_email: edit.recipientEmail.toLowerCase(),
          sender_name: edit.senderName,
          message: edit.message || null,
          ...(newDay ? { deliver_on: deliverOn } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq("id", id)
        .in("status", EDITABLE)
        .gte("expires_at", today);
      const { data: taken, error: writeError } = await (
        newDay
          ? update
              .eq("status", "paid")
              .is("delivery_claimed_at", null)
              .is("delivered_at", null)
          : update
      ).select("id");
      if (writeError) throw new Error("write");
      if (((taken ?? []) as unknown[]).length === 0) {
        // Changed between the read and the write: say what stopped it.
        const now = await readStatus(call.db, id);
        if (now === "gone") return { ok: false, error: "not_found" };
        return {
          ok: false,
          error:
            newDay && EDITABLE.includes(now) ? "day_locked" : "not_editable",
        };
      }
      console.info(
        `[gifts] gift ${id} was edited by team member ${call.team.userId}`,
      );
      return { ok: true };
    },
  );
  return run.done ? run.value : { ok: false, error: run.error };
}
