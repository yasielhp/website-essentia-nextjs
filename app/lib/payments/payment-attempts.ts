import {
  redsysCodeOfError,
  redsysReasonKind,
  type RedsysReasonKind,
} from "./redsys-response";

/**
 * The online payment attempts of one booking, read from its history: one per
 * Redsys order the checkout opened (`payment/checkout`), with what Redsys
 * answered for it (`payment/paid`, `payment/failed`, `payment/duplicate`, all
 * written under the same order number as `provider_id`). Pure and
 * browser-safe: the transactions sheet draws it.
 *
 * An order Redsys never answered is the usual abandoned payment: the client
 * closed the bank's page or never came back. Redsys only notifies a payment
 * that was authorised or refused (a «Cancelar» pressed on its page included,
 * code 9915), so silence is told apart from a refusal.
 */

/** How long an unanswered order may still be a client at the bank's page. */
export const ANSWER_WAIT_MS = 30 * 60_000;

export type PaymentOutcome =
  /** Redsys authorised it. */
  | "paid"
  /** Redsys refused it; `code` and `reason` say why. */
  | "refused"
  /** Authorised for a booking that already held money: owed back. */
  | "duplicate"
  /** No answer yet, and the booking still waits for its payment. */
  | "waiting"
  /** No answer ever came: the payment was left at the bank's page. */
  | "no_answer";

export type PaymentAttempt = {
  /** Redsys's order number, as the Redsys portal shows it. */
  orderId: string | null;
  /** When the checkout opened it; null for an answer with no checkout line. */
  openedAt: string | null;
  /** The checkout's own line (amount, order, coupon), as written then. */
  openedSummary: string | null;
  outcome: PaymentOutcome;
  /** When Redsys's answer was recorded. */
  answeredAt: string | null;
  /** Redsys's response code of a refusal, four digits. */
  code: string | null;
  /** What that code means; null unless the attempt was refused. */
  reason: RedsysReasonKind | null;
};

/** The fields of a history entry this reads. */
export type PaymentEventLike = {
  id: string;
  channel: string;
  event: string;
  providerId?: string | null;
  error: string | null;
  summary: string;
  createdAt: string;
};

type Draft = {
  orderId: string | null;
  openedAt: string | null;
  openedSummary: string | null;
  paid: string | null;
  duplicate: string | null;
  refused: { at: string; code: string | null } | null;
};

const ANSWERS = new Set(["paid", "failed", "duplicate"]);

function later(a: string | null, b: string): string {
  return a !== null && a >= b ? a : b;
}

/**
 * Newest attempt first. `bookingOpen` is whether the booking still waits for
 * the bank (`isAwaitingBankPayment` of `app/lib/bookings/awaiting-payment.ts`):
 * only then can an unanswered order be a client still at the bank's page.
 */
export function paymentAttempts(
  events: readonly PaymentEventLike[],
  { now, bookingOpen }: { now: number; bookingOpen: boolean },
): PaymentAttempt[] {
  const drafts = new Map<string, Draft>();
  const ordered = [...events]
    .filter((e) => e.channel === "payment")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const draftOf = (key: string, orderId: string | null): Draft => {
    let draft = drafts.get(key);
    if (!draft) {
      draft = {
        orderId,
        openedAt: null,
        openedSummary: null,
        paid: null,
        duplicate: null,
        refused: null,
      };
      drafts.set(key, draft);
    }
    return draft;
  };

  for (const e of ordered) {
    const orderId = e.providerId?.trim() || null;
    if (e.event === "checkout") {
      const draft = draftOf(orderId ?? `event:${e.id}`, orderId);
      if (draft.openedAt === null) {
        draft.openedAt = e.createdAt;
        draft.openedSummary = e.summary;
      }
      continue;
    }
    // An answer with no order number cannot be tied to an attempt (a payment
    // taken at the desk is not an online attempt): left to the booking page.
    if (!ANSWERS.has(e.event) || orderId === null) continue;
    const draft = draftOf(orderId, orderId);
    if (e.event === "paid") draft.paid = later(draft.paid, e.createdAt);
    else if (e.event === "duplicate")
      draft.duplicate = later(draft.duplicate, e.createdAt);
    else draft.refused = { at: e.createdAt, code: redsysCodeOfError(e.error) };
  }

  const attempts: PaymentAttempt[] = [...drafts.values()].map((d) => {
    const base = {
      orderId: d.orderId,
      openedAt: d.openedAt,
      openedSummary: d.openedSummary,
    };
    // Money that arrived outranks a refusal on the same order: the webhook
    // never lets a refusal undo a payment, and neither does this.
    if (d.duplicate !== null)
      return {
        ...base,
        outcome: "duplicate",
        answeredAt: d.duplicate,
        code: null,
        reason: null,
      };
    if (d.paid !== null)
      return {
        ...base,
        outcome: "paid",
        answeredAt: d.paid,
        code: null,
        reason: null,
      };
    if (d.refused !== null)
      return {
        ...base,
        outcome: "refused",
        answeredAt: d.refused.at,
        code: d.refused.code,
        reason: redsysReasonKind(d.refused.code),
      };
    const opened = d.openedAt === null ? NaN : Date.parse(d.openedAt);
    const stillAtBank =
      bookingOpen && Number.isFinite(opened) && now - opened < ANSWER_WAIT_MS;
    return {
      ...base,
      outcome: stillAtBank ? "waiting" : "no_answer",
      answeredAt: null,
      code: null,
      reason: null,
    };
  });

  const when = (a: PaymentAttempt) => a.openedAt ?? a.answeredAt ?? "";
  return attempts.sort((a, b) => when(b).localeCompare(when(a)));
}

export type CheckoutFigures = {
  amountEur: number;
  coupon: { code: string; discountEur: number } | null;
};

// `Pago iniciado · 63,00 € · pedido 797512783141 · cupón BIENVENIDA10 −7,00 €`
const CHECKOUT_LINE =
  /^Pago iniciado · ([\d.]+,\d{2})\s€ · pedido \S+(?: · cupón (\S+) −([\d.]+,\d{2})\s€)?$/;

const euros = (text: string) =>
  Number(text.replaceAll(".", "").replace(",", "."));

/**
 * The figures inside the checkout's own line, so the sheet can give each its
 * name. Null for a line written any other way: the sheet then shows it as it
 * is, rather than guess.
 */
export function checkoutFigures(
  summary: string | null,
): CheckoutFigures | null {
  const m = summary?.match(CHECKOUT_LINE);
  if (!m) return null;
  return {
    amountEur: euros(m[1]!),
    coupon: m[2] ? { code: m[2], discountEur: euros(m[3]!) } : null,
  };
}
