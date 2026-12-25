import { CANCELLATION_WINDOW_HOURS } from "@/constants/booking";
import { isPrepaid } from "@/lib/payments/amounts";

/**
 * What a cancelled booking owes back, read from the booking and its payment
 * history. Pure, so the cancellation paths, the dashboard and the tests agree.
 *
 * Nothing here returns money: Redsys refunds are made by hand in its portal.
 * What the code keeps is the record: a `refund_owed` entry when a booking
 * paid online is cancelled at least 24 hours before (or inside them, when
 * the team decides to refund anyway), a `refund_waived` entry when it is
 * cancelled later and nothing is owed, and a `refunded` entry when an
 * administrator marks the money as returned. No column holds the state: it is
 * those entries plus `payment_status`, so no migration is needed.
 *
 * Bookings drawn from a bonus or redeemed with a gift card (`isPrepaid`) are
 * out of it: the money was paid for the bonus or the card, not the session.
 */

/** The history's words for the three steps (`booking_events.event`). */
export const REFUND_OWED = "refund_owed";
export const REFUND_WAIVED = "refund_waived";
export const REFUNDED = "refunded";
/**
 * Why a `refund_owed` is owed on a booking that was NOT cancelled: its money
 * arrived for an hour another booking already held (`handleBookingPaid`), so
 * it was recorded on the booking as it stood, unconfirmed (a draft).
 */
export const SLOT_TAKEN_REASON = "slot_taken";
/**
 * Why a `refund_owed` is owed on a booking that STAYS paid and confirmed: the
 * money that arrived for an order was MORE than the booking cost at that
 * moment (the client paid a bank page opened before a coupon or a discount
 * lowered the price, `handleBookingPaid`). Only the excess is owed, and it is
 * kept apart from the booking's own refund lifecycle (cancel, waive, return):
 * a late cancellation or a reactivation settles the price, never the excess.
 */
export const OVERPAID_REASON = "overpaid";

/** The columns of a booking the rules read. */
export type RefundBooking = {
  status: string | null;
  payment_status: string | null;
  payment_mode: string | null;
  amount_paid_eur: number | string | null;
  /** The Redsys order number, under its historical name. */
  stripe_session_id: string | null;
  balance_settled_method: string | null;
  /**
   * The booking's price now. Read only by the return of an excess (the floor
   * its amount is never lowered below, when no entry carries the price the
   * excess was judged against).
   */
  price_eur?: number | string | null;
};

/** One `channel = 'payment'` entry of the booking's history, oldest first. */
export type PaymentEntry = {
  event: string;
  actor_role: string | null;
  provider_id: string | null;
  payload: Record<string, unknown> | null;
  created_at: string;
  /** `failed` marks an entry that records a doubt, not a fact: never counted. */
  status?: string | null;
};

/** An entry that states a fact (not a `failed` one, which records a doubt). */
const counts = (e: PaymentEntry) => e.status !== "failed";

/**
 * An entry about a DUPLICATE payment (a second authorisation for a booking
 * already paid): its refund is owed on its own order and kept apart from the
 * booking's own refund (`duplicateRefunds`); the booking's money never counted
 * it.
 */
export const isDuplicate = (e: PaymentEntry) => e.payload?.duplicate === true;

/** The booking's own refund entries: facts, and not about a duplicate. */
const own = (e: PaymentEntry) => counts(e) && !isDuplicate(e);

/** An entry about the EXCESS of an overpayment (`OVERPAID_REASON`). */
const isOverpaid = (e: PaymentEntry) => e.payload?.reason === OVERPAID_REASON;

/** What was paid online, and the Redsys order that took it. */
export type OnlinePayment = { orderId: string | null; onlineEur: number };

export type RefundState =
  | { kind: "none" }
  /**
   * `overpaid` is set only when what is owed is the EXCESS of a payment on a
   * booking that stays paid (`OVERPAID_REASON`): the screen says so.
   */
  | { kind: "owed"; amountEur: number; overpaid?: true }
  | { kind: "refunded"; amountEur: number };

/** What the dashboard shows of a booking's online payment and its refund. */
export type BookingRefundView = OnlinePayment & {
  state: RefundState;
  /**
   * What the booking says was paid under its order when no Redsys payment is
   * recorded: to be checked in the portal before returning anything (0 when
   * the payment is on record, or there is none).
   */
  unverifiedEur: number;
  /**
   * What the booking could return if it were cancelled (0 when nothing can):
   * the edit screen reads it for the choice it offers on a cancellation.
   */
  refundableEur: number;
  /**
   * What "Marcar como reembolsado" may record NOW (`markNowEur`): the same
   * figure on a cancelled booking, only the excess on one that stays paid.
   */
  markableNowEur: number;
  /**
   * True for an administrator, on a cancelled booking with money to return, or
   * on a draft whose payment arrived for an hour already taken (`refundOpen`).
   */
  canMark: boolean;
  /** Second payments for this booking, each owed back on its own order. */
  duplicates: DuplicateRefund[];
  /** True for an administrator: a duplicate can be marked as returned. */
  canMarkDuplicates: boolean;
};

/** Why marking a refund was refused (`markBookingRefunded`). */
export type MarkRefundError =
  | "unauthorized"
  | "invalid"
  | "not_found"
  | "not_cancelled"
  | "nothing_to_refund"
  | "exceeds"
  | "conflict"
  | "failed";

export type RefundReason =
  /** Nothing was paid online: there is nothing to return. */
  | "nothing_online"
  /** It looks paid online but no Redsys payment is on record: to check. */
  | "unverified"
  /** Cancelled at least 24 hours before: the Terms promise the refund. */
  | "in_advance"
  /** Inside the last 24 hours (or after the session): no refund. */
  | "late"
  /** Inside the last 24 hours, and the team chose to refund all the same. */
  | "late_team_refunds";

export type RefundDecision = { owed: boolean; reason: RefundReason };

const toCents = (eur: number) => Math.round(eur * 100);

/** The amount an entry carries, or 0. */
export function entryAmount(entry: Pick<PaymentEntry, "payload">): number {
  const value = Number(entry.payload?.amountEur);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Money that came through Redsys: ONLY the payments the webhook recorded
 * after a signed, authorised notification (actor `system`, with the order
 * number). A payment taken at the desk has neither, and an order number on the
 * booking proves nothing: it is written when the checkout STARTS, so a client
 * who gave up at the bank and paid at the desk has one too. Without that
 * evidence nothing is owed and nobody is told to refund (`suspectedOnline`
 * only asks somebody to check).
 */
export function onlinePayment(
  booking: RefundBooking,
  entries: PaymentEntry[],
): OnlinePayment {
  if (isPrepaid(booking.payment_mode)) return { orderId: null, onlineEur: 0 };

  const redsys = entries.filter(
    (e) => e.event === "paid" && e.actor_role === "system" && e.provider_id,
  );
  if (redsys.length > 0) {
    const cents = redsys.reduce((sum, e) => sum + toCents(entryAmount(e)), 0);
    return {
      orderId: redsys.at(-1)?.provider_id ?? null,
      onlineEur: cents / 100,
    };
  }

  return { orderId: null, onlineEur: 0 };
}

/**
 * A booking that LOOKS paid online but has no Redsys payment in its history
 * (the entry was never written, or the history could not be read): paid,
 * under an order number, nothing taken at the desk. Not a debt, a doubt: the
 * office is asked to check the order in the Redsys portal. The amount is what
 * the booking held before any refund marked on it.
 */
export function suspectedOnline(
  booking: RefundBooking,
  entries: PaymentEntry[],
): { orderId: string; amountEur: number } | null {
  if (isPrepaid(booking.payment_mode) || !booking.stripe_session_id) {
    return null;
  }
  if (onlinePayment(booking, entries).onlineEur > 0) return null;
  if (!["paid", "deposit_paid"].includes(booking.payment_status ?? "")) {
    return null;
  }
  if (booking.balance_settled_method) return null;
  const held =
    toCents(Number(booking.amount_paid_eur ?? 0)) + refundedCents(entries);
  return held > 0
    ? { orderId: booking.stripe_session_id, amountEur: held / 100 }
    : null;
}

/**
 * Whether cancelling now leaves money to return.
 *
 * At least 24 hours before, always: whoever cancels, the Terms promise it. A
 * client cannot cancel later than that on their own (the link refuses), so a
 * late cancellation is the team's, and the team decides, "no refund" unless
 * they say otherwise: the late ones are mostly a client calling at the last
 * minute or not turning up, which the Terms do not refund; when it is the
 * centre that cancels (somebody ill, a room lost), the team ticks it.
 */
export function refundOnCancel(input: {
  onlineEur: number;
  hoursBefore: number;
  by: "client" | "team";
  teamRefundsLate?: boolean;
}): RefundDecision {
  if (!(input.onlineEur > 0)) return { owed: false, reason: "nothing_online" };
  if (input.hoursBefore >= CANCELLATION_WINDOW_HOURS) {
    return { owed: true, reason: "in_advance" };
  }
  if (input.by === "team" && input.teamRefundsLate === true) {
    return { owed: true, reason: "late_team_refunds" };
  }
  return { owed: false, reason: "late" };
}

/**
 * What the edit screen recorded as the team's choice: true when the refund is
 * owed. At least 24 hours before (as the screen measured it, when "Cancelada"
 * was chosen) it is owed and the screen said so; inside them, the box. Sent to
 * the server as `refundLate`, so a save a few seconds past the 24 hours still
 * records what the person was shown.
 */
export function teamChoiceOnSave(input: {
  refundableEur: number;
  shownInAdvance: boolean;
  ticked: boolean;
}): boolean {
  if (!(input.refundableEur > 0)) return false;
  return input.shownInAdvance || input.ticked;
}

/**
 * Whether a dashboard save that cancels would also take away the money a
 * refund is owed on: the payment set back to unpaid, or its amount lowered.
 * Such a save is refused: the money paid online is returned and recorded with
 * "Marcar como reembolsado", never by editing the payment.
 */
export function cancelErasesOnlinePayment(
  booking: RefundBooking,
  entries: PaymentEntry[],
  payload: { payment_status?: string | null; amount_paid_eur?: number | null },
): boolean {
  if (refundableEur(booking, entries, onlinePayment(booking, entries)) <= 0) {
    return false;
  }
  const lowersStatus =
    payload.payment_status !== undefined &&
    !["paid", "deposit_paid"].includes(payload.payment_status ?? "");
  const lowersAmount =
    payload.amount_paid_eur !== undefined &&
    toCents(Number(payload.amount_paid_eur ?? 0)) <
      toCents(Number(booking.amount_paid_eur ?? 0));
  return lowersStatus || lowersAmount;
}

/**
 * Cents already marked as returned. What is marked as the return of an EXCESS
 * (`refunded` entries tagged `overpaid`) is never counted beyond the excess
 * that was owed: a return cannot exceed the debt it clears. Two
 * administrators pressing at once on a booking whose amount already equals its
 * price both write (there is nothing for their conditional updates to
 * conflict on), and the second return is money the books never held, which
 * would read as refunded twice and make a later cancellation under-refund.
 */
function refundedCents(entries: PaymentEntry[]): number {
  let excessOwed = 0;
  let ordinary = 0;
  let excess = 0;
  for (const e of entries) {
    if (!own(e)) continue;
    if (e.event === REFUND_OWED && isOverpaid(e)) {
      excessOwed += toCents(entryAmount(e));
    } else if (e.event === REFUNDED) {
      if (isOverpaid(e)) excess += toCents(entryAmount(e));
      else ordinary += toCents(entryAmount(e));
    }
  }
  return ordinary + Math.min(excess, excessOwed);
}

/**
 * What can still be marked as returned: the online money, less what was
 * already returned, and never more than the booking still holds.
 */
export function refundableEur(
  booking: RefundBooking,
  entries: PaymentEntry[],
  online: OnlinePayment,
): number {
  if (isPrepaid(booking.payment_mode)) return 0;
  if (!["paid", "deposit_paid"].includes(booking.payment_status ?? "")) {
    return 0;
  }
  const left = Math.min(
    toCents(online.onlineEur) - refundedCents(entries),
    toCents(Number(booking.amount_paid_eur ?? 0)),
  );
  return left > 0 ? left / 100 : 0;
}

/**
 * What clients paid ABOVE the price and is still owed back, in cents: the
 * `refund_owed` entries of reason `overpaid`, less the `refunded` ones marked
 * on them as an excess. A pool for the booking, with the order of the latest
 * excess (the one the Redsys portal is asked for). Independent of the
 * cancellation's own words: see `OVERPAID_REASON`.
 */
export function overpaidOwed(entries: PaymentEntry[]): {
  owedCents: number;
  orderId: string | null;
} {
  let owed = 0;
  let back = 0;
  let orderId: string | null = null;
  for (const e of entries) {
    if (!own(e) || !isOverpaid(e)) continue;
    if (e.event === REFUND_OWED) {
      owed += toCents(entryAmount(e));
      orderId = e.provider_id ?? orderId;
    } else if (e.event === REFUNDED) {
      back += toCents(entryAmount(e));
    }
  }
  return { owedCents: Math.max(owed - back, 0), orderId };
}

/**
 * Whether the excess of this Redsys order was already recorded as owed: the
 * webhook writes one debt per order, ever, and asks before it adds another.
 */
export function hasOverpaidDebt(
  entries: PaymentEntry[],
  orderId: string,
): boolean {
  return entries.some(
    (e) =>
      e.event === REFUND_OWED &&
      own(e) &&
      isOverpaid(e) &&
      e.provider_id === orderId,
  );
}

/** The price the latest excess carries (what the money was compared with). */
function recordedExcessPriceCents(entries: PaymentEntry[]): number | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]!;
    if (e.event !== REFUND_OWED || !own(e) || !isOverpaid(e)) continue;
    const price = Number(e.payload?.priceEur);
    if (Number.isFinite(price) && price > 0) return toCents(price);
  }
  return null;
}

/**
 * What of the excess is REALLY still owed, in cents: the pool, and never more
 * than what was paid online above the price and not returned since. Without
 * the second cap a payment returned some other way (a cancellation's partial
 * return of exactly the excess, then the booking brought back) would leave a
 * ghost excess owed again for money the centre no longer holds. Skipped when
 * the entry carries no price: nothing can be said to be above it.
 */
function excessLeftCents(
  entries: PaymentEntry[],
  mode: string | null | undefined,
): number {
  const pool = overpaidOwed(entries).owedCents;
  if (pool <= 0) return 0;
  const price = recordedExcessPriceCents(entries);
  if (price === null) return pool;
  const online = toCents(
    onlinePayment({ payment_mode: mode ?? null } as RefundBooking, entries)
      .onlineEur,
  );
  return Math.max(Math.min(pool, online - refundedCents(entries) - price), 0);
}

/**
 * The price an excess is measured against, in cents: the one the webhook
 * recorded with the latest excess (what the money was compared with), else
 * the booking's own. Null when neither is known: nothing can be said to be
 * above a price nobody knows.
 */
function excessPriceCents(
  booking: Pick<RefundBooking, "price_eur">,
  entries: PaymentEntry[],
): number | null {
  const recorded = recordedExcessPriceCents(entries);
  if (recorded !== null) return recorded;
  const current = Number(booking.price_eur);
  return booking.price_eur != null && Number.isFinite(current) && current > 0
    ? toCents(current)
    : null;
}

/**
 * The write that records `amountEur` of an EXCESS as returned on a booking
 * that stays paid. NOT `refundPatch`: that one turns a booking `refunded` when
 * the amount reaches what it holds, which is right for a cancelled booking
 * whose payment goes back and wrong for one whose client keeps her session.
 * Here the books are lowered by at most what they hold ABOVE the price: never
 * below the price, never raised, and `payment_status` is never touched. When
 * staff already fixed the amount by hand (or lowered it under the price) the
 * amount stays as it is; the return is still written to the history, so the
 * pending refund clears.
 */
export function excessPatch(
  booking: Pick<RefundBooking, "amount_paid_eur" | "price_eur">,
  entries: PaymentEntry[],
  amountEur: number,
): { amount_paid_eur: number } {
  const paid = toCents(Number(booking.amount_paid_eur ?? 0));
  const price = excessPriceCents(booking, entries);
  if (price === null) return { amount_paid_eur: paid / 100 };
  const lower = Math.min(toCents(amountEur), Math.max(paid - price, 0));
  return { amount_paid_eur: (paid - lower) / 100 };
}

/**
 * Whether the booking's money may be owed back by the cancellation lifecycle,
 * and marked as returned: a cancelled booking, or a draft whose payment
 * arrived for an hour another booking held (its last word is a `refund_owed`
 * for that reason). The second is never cancelled: the team either finds it
 * another hour (and confirms it, which withdraws the refund) or returns the
 * money from its page. The excess of an overpayment is not a word of this
 * lifecycle (`overpaidOwed`), so its entries are skipped here.
 */
export function lifecycleOpen(
  booking: Pick<RefundBooking, "status">,
  entries: PaymentEntry[],
): boolean {
  if (booking.status === "cancelled") return true;
  if (booking.status !== "draft") return false;
  let lastWord: PaymentEntry | undefined;
  for (const e of entries) {
    if (
      (e.event === REFUND_OWED || e.event === REFUND_WAIVED) &&
      own(e) &&
      !isOverpaid(e)
    ) {
      lastWord = e;
    }
  }
  return (
    lastWord?.event === REFUND_OWED &&
    lastWord.payload?.reason === SLOT_TAKEN_REASON
  );
}

/**
 * Whether money may be owed back and marked as returned on this booking: the
 * lifecycle above, or an excess a client paid on a booking that stays paid
 * (`overpaidOwed`), which is never cancelled first.
 */
export function refundOpen(
  booking: Pick<RefundBooking, "status"> & Partial<RefundBooking>,
  entries: PaymentEntry[],
): boolean {
  return (
    lifecycleOpen(booking, entries) ||
    excessLeftCents(entries, booking.payment_mode) > 0
  );
}

/**
 * Where the refund stands, decided by the LATEST word on it: a `refund_owed`
 * stands until a later `refund_waived` (a late cancellation after a
 * reactivation, or the reactivation itself) or the `refunded` entries after it
 * settle it, and only while the booking is cancelled. Owed is what that last
 * `refund_owed` named, less what was returned since; returned, or nothing.
 *
 * When that lifecycle owes nothing, the excess of an overpayment may still be
 * owed (`overpaid: true`): the client paid more than the price, whatever
 * happened to the booking since, and only marking it returned (or the whole
 * payment returned) settles it. Never more than the booking still holds.
 */
export function refundState(
  booking: RefundBooking,
  entries: PaymentEntry[],
  online: OnlinePayment,
): RefundState {
  const returned = refundedCents(entries);
  if (booking.payment_status === "refunded") {
    return {
      kind: "refunded",
      amountEur: returned > 0 ? returned / 100 : online.onlineEur,
    };
  }

  let last = -1;
  entries.forEach((e, i) => {
    if (
      (e.event === REFUND_OWED || e.event === REFUND_WAIVED) &&
      own(e) &&
      !isOverpaid(e)
    ) {
      last = i;
    }
  });
  const lastWord = last >= 0 ? entries[last] : undefined;
  if (lifecycleOpen(booking, entries) && lastWord?.event === REFUND_OWED) {
    const owed = toCents(entryAmount(lastWord));
    const returnedSince = refundedCents(entries.slice(last + 1));
    const left = Math.min(
      owed - returnedSince,
      toCents(refundableEur(booking, entries, online)),
    );
    if (left > 0) return { kind: "owed", amountEur: left / 100 };
  }

  const excess = Math.min(
    excessLeftCents(entries, booking.payment_mode),
    toCents(refundableEur(booking, entries, online)),
  );
  if (excess > 0)
    return { kind: "owed", amountEur: excess / 100, overpaid: true };

  return returned > 0
    ? { kind: "refunded", amountEur: returned / 100 }
    : { kind: "none" };
}

/** Everything already marked as returned on the booking, in euros. */
export function refundedEur(entries: PaymentEntry[]): number {
  return refundedCents(entries) / 100;
}

/**
 * The write that records `amountEur` as returned. Part of it: the booking
 * keeps the rest as income (its `amount_paid_eur` goes down to what it still
 * holds) and its state stays. The rest of it: the booking becomes `refunded`,
 * which the ledger stops counting as income, and `amount_paid_eur` becomes the
 * TOTAL returned (`alreadyRefundedEur`, the earlier partial refunds, plus this
 * one), so the ledger's "refunded" row says 100 € after 40 € and 60 €, not the
 * last 60 €.
 */
export function refundPatch(
  booking: Pick<RefundBooking, "amount_paid_eur">,
  amountEur: number,
  alreadyRefundedEur = 0,
):
  | { payment_status: "refunded"; amount_paid_eur: number }
  | { amount_paid_eur: number } {
  const paid = toCents(Number(booking.amount_paid_eur ?? 0));
  const back = toCents(amountEur);
  return back >= paid
    ? {
        payment_status: "refunded",
        amount_paid_eur: (toCents(alreadyRefundedEur) + back) / 100,
      }
    : { amount_paid_eur: (paid - back) / 100 };
}

/**
 * What an administrator may mark as returned: the online money on record, or,
 * when there is none, what a booking that looks paid online held (they mark it
 * after checking the order in the portal, which is the evidence then).
 */
export function markableEur(
  booking: RefundBooking,
  entries: PaymentEntry[],
): number {
  const online = onlinePayment(booking, entries);
  if (online.onlineEur > 0) return refundableEur(booking, entries, online);
  const suspect = suspectedOnline(booking, entries);
  return suspect
    ? refundableEur(booking, entries, {
        orderId: suspect.orderId,
        onlineEur: suspect.amountEur,
      })
    : 0;
}

/**
 * What "Marcar como reembolsado" may record right now. On a cancelled booking,
 * or a draft whose hour was taken, whatever is refundable (`markableEur`): the
 * whole payment is what is going back. On any other booking the only thing
 * owed is the EXCESS of an overpayment, so the amount is capped at the excess
 * still outstanding (the pool) and at what the booking holds, and is 0 once it
 * is marked returned, however much `markableEur` says the booking could return
 * if it were cancelled.
 *
 * It is NOT capped at what the books hold above the price: the money really
 * left the Redsys account, and staff may have fixed `amount_paid_eur` by hand
 * since, so refusing the mark would leave the refund pending for ever. What
 * protects the books is the write (`excessPatch`): it lowers the amount by at
 * most what is held above the price and never touches `payment_status`.
 */
export function markNowEur(
  booking: RefundBooking,
  entries: PaymentEntry[],
): number {
  const base = toCents(markableEur(booking, entries));
  if (lifecycleOpen(booking, entries)) return base / 100;
  return Math.min(base, excessLeftCents(entries, booking.payment_mode)) / 100;
}

/** A duplicate payment and what is still owed back on it. */
export type DuplicateRefund = {
  orderId: string;
  amountEur: number;
  owedEur: number;
};

/**
 * Every duplicate payment of the booking, by its own order: what it took and
 * what is still owed (its `refund_owed`, less the `refunded` entries on the
 * same order). Independent of the booking's state: a duplicate that arrives
 * after the booking was refunded or cancelled is owed all the same.
 */
export function duplicateRefunds(entries: PaymentEntry[]): DuplicateRefund[] {
  const byOrder = new Map<string, { owed: number; back: number }>();
  for (const e of entries) {
    if (!isDuplicate(e) || !counts(e) || !e.provider_id) continue;
    const row = byOrder.get(e.provider_id) ?? { owed: 0, back: 0 };
    if (e.event === REFUND_OWED) row.owed += toCents(entryAmount(e));
    if (e.event === REFUNDED) row.back += toCents(entryAmount(e));
    byOrder.set(e.provider_id, row);
  }
  return [...byOrder.entries()]
    .filter(([, row]) => row.owed > 0)
    .map(([orderId, row]) => ({
      orderId,
      amountEur: row.owed / 100,
      owedEur: Math.max(row.owed - row.back, 0) / 100,
    }));
}

/**
 * The figures "Marcar como reembolsado" opens with: the amount it starts at
 * and the most it may record. Both are what can be marked NOW
 * (`markableNowEur`), never `refundableEur` (what the booking could return if
 * it were cancelled): on a live booking that overpaid, the dialog must not
 * offer the whole payment.
 */
export function markDialogFigures(view: BookingRefundView): {
  amountEur: number;
  maxEur: number;
} {
  return {
    amountEur:
      view.state.kind === "owed" ? view.state.amountEur : view.markableNowEur,
    maxEur: view.markableNowEur,
  };
}

/** The dashboard's view of it, from what the server read. */
export function refundView(
  booking: RefundBooking,
  entries: PaymentEntry[],
  isAdmin: boolean,
): BookingRefundView {
  const online = onlinePayment(booking, entries);
  const suspect = suspectedOnline(booking, entries);
  const markable = markableEur(booking, entries);
  const markNow = markNowEur(booking, entries);
  return {
    orderId: online.orderId ?? suspect?.orderId ?? null,
    onlineEur: online.onlineEur,
    unverifiedEur: suspect?.amountEur ?? 0,
    state: refundState(booking, entries, online),
    refundableEur: markable,
    markableNowEur: markNow,
    canMark: isAdmin && refundOpen(booking, entries) && markNow > 0,
    duplicates: duplicateRefunds(entries),
    canMarkDuplicates: isAdmin,
  };
}
