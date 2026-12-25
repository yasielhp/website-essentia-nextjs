import type { GiftCardView } from "@/lib/gifts/admin";
import { formatLongDate, formatPrice } from "@/utils/format";
import { fill, type GiftCopy } from "./copy";
import { FREE_METHOD } from "@/lib/payments/methods";

/**
 * What the gift cards screen says about a card, decided apart from the markup
 * so it is tested on its own. Pure and browser-safe (the type of a card is
 * imported for its shape only).
 */

type Locale = "es" | "en";

const STATUSES = ["paid", "delivered", "redeemed", "cancelled"] as const;

/** The status in words; an unknown one is shown as it came. */
export function statusLabel(copy: GiftCopy, status: string): string {
  if (isUnpaid({ status })) return copy.status.pending;
  return (STATUSES as readonly string[]).includes(status)
    ? copy.status[status as (typeof STATUSES)[number]]
    : status;
}

/**
 * Where its payment is to be found: the bank's order of a card bought on the
 * website, or how a card made by the team was paid at the centre (its own
 * number is nothing the bank knows).
 */
export function paymentLabel(
  copy: GiftCopy,
  card: Pick<GiftCardView, "paidMethod" | "redsysOrder">,
): string {
  if (card.paidMethod === FREE_METHOD) return copy.methods.free;
  return card.paidMethod
    ? fill(copy.paidAtCentre, { method: copy.methods[card.paidMethod] })
    : card.redsysOrder;
}

/** When it goes out, or went out, in words. */
export function deliveryLabel(
  copy: GiftCopy,
  card: Pick<GiftCardView, "deliverOn" | "deliveredAt">,
  locale: Locale,
): string {
  if (card.deliveredAt) {
    return fill(copy.delivery.sentOn, {
      day: formatLongDate(card.deliveredAt.slice(0, 10), locale),
    });
  }
  return card.deliverOn
    ? fill(copy.delivery.on, { day: formatLongDate(card.deliverOn, locale) })
    : copy.delivery.immediate;
}

/**
 * The things about a card that need a person, in words and in the order of
 * their weight: a payment that is not what it should be, a card nobody knows
 * was sent, a receipt owed, a card past its day.
 */
export function noticesOf(
  copy: GiftCopy,
  card: Pick<
    GiftCardView,
    | "status"
    | "paymentFlag"
    | "stuck"
    | "receiptPending"
    | "expired"
    | "amountPaidCents"
    | "priceCents"
    | "paidMethod"
    | "redeemedBooking"
  >,
  locale: Locale,
): string[] {
  const notices: string[] = [];
  if (card.status === "cancelled") {
    notices.push(
      card.paidMethod === FREE_METHOD
        ? copy.flags.cancelledFree
        : card.paidMethod
          ? copy.flags.cancelledDesk
          : copy.flags.cancelled,
    );
  }
  if (card.paymentFlag === "amount_mismatch") {
    notices.push(
      fill(copy.flags.amountMismatch, {
        paid: formatPrice((card.amountPaidCents ?? 0) / 100, locale),
        price: formatPrice(card.priceCents / 100, locale),
      }),
    );
  } else if (card.paymentFlag === "amount_unreadable") {
    notices.push(copy.flags.amountUnreadable);
  }
  if (card.stuck) notices.push(copy.flags.stuck);
  if (card.receiptPending) notices.push(copy.flags.receiptPending);
  if (card.expired) notices.push(copy.flags.expired);
  const restore = restoreFlag(copy, card);
  if (restore) notices.push(restore);
  return notices;
}

/** An order nobody paid: the buyer left the bank's page, or it was refused. */
export function isUnpaid(card: Pick<GiftCardView, "status">): boolean {
  return card.status === "pending" || card.status === "failed";
}

/** What «Filtros» asks of the list; an absent or empty one asks nothing. */
export type GiftFilters = Partial<Record<"status", string>>;

/** The cards that answer every filter in use, in the order they came. */
export function filterGifts<C extends Pick<GiftCardView, "status">>(
  cards: C[],
  { status }: GiftFilters,
): C[] {
  return cards.filter(
    (card) => !status || (isUnpaid(card) ? "pending" : card.status) === status,
  );
}

/** Whether the team may redeem it: paid or delivered, and not past its day. */
export function canRedeem(card: Pick<GiftCardView, "status" | "expired">) {
  return (
    (card.status === "paid" || card.status === "delivered") && !card.expired
  );
}

/**
 * Whether «Reenviar» is offered: a card already delivered, or paid and due
 * (its day has come), as the server judged it (`resendable`); never a card set
 * for a later day, which goes by itself on its day, nor one past its last day.
 * The server applies the same rule again when the button is pressed.
 */
export function canResend(card: Pick<GiftCardView, "status" | "resendable">) {
  return (
    (card.status === "paid" || card.status === "delivered") && card.resendable
  );
}

/** Whether the team may cancel it (the withdrawal): paid or delivered, never one redeemed. */
export function canCancel(card: Pick<GiftCardView, "status">) {
  return card.status === "paid" || card.status === "delivered";
}

/**
 * Whether the team may edit it: a card that still works (paid or delivered, not
 * past its last day). The server holds the same rule in its one conditional
 * write.
 */
export function canEdit(card: Pick<GiftCardView, "status" | "expired">) {
  return (
    (card.status === "paid" || card.status === "delivered") && !card.expired
  );
}

/** Whether the team may put it back: only a redeemed card. */
export function canRestore(card: Pick<GiftCardView, "status">) {
  return card.status === "redeemed";
}

/**
 * The notice of a redeemed card whose booking
 * was cancelled since (the team checks the 24-hour rule and decides; nothing
 * puts the card back by itself), or could not be read. Null otherwise.
 */
export function restoreFlag(
  copy: GiftCopy,
  card: Pick<GiftCardView, "status" | "redeemedBooking">,
): string | null {
  if (card.status !== "redeemed") return null;
  if (card.redeemedBooking === "cancelled") return copy.flags.bookingCancelled;
  if (card.redeemedBooking === "unreadable") {
    return copy.flags.bookingUnreadable;
  }
  return null;
}

/** An error key from the server as the screen's own line, never the key itself. */
export function errorText(copy: GiftCopy, key: string): string {
  return (copy.errors as Record<string, string>)[key] ?? copy.errors.failed;
}
