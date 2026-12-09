import { holdsMoney } from "@/lib/payments/checkout-order";
import { DESK_ROLES } from "./awaiting-payment";
import { sessionStartsAt } from "./cancellation-window";

/**
 * The rules of the PAYMENT LINK (point 2.5 of the corrections): the team makes
 * a booking from the dashboard as «pendiente de pago» and sends the client a
 * signed link (`pay-token.ts`) that opens the Redsys payment for THAT booking.
 * Paid, it confirms itself like a web booking; unpaid by the link's expiry, the
 * hour is released (`run-expire-unpaid.ts`).
 *
 * PURE, and apart from the writer (`issue-payment-link.ts`) on purpose: the
 * cron, the checkout and the screens ask the same questions of the same rows.
 *
 * THE EXPIRY lives in the booking's history, not in the token: every link made
 * writes a `payment/payment_link` entry whose payload says until when it
 * works, and the cron reads the LATEST one. A booking with no such entry is
 * never released by the cron (a desk booking is the team's, not the web's).
 */

/** How long a link works, at most (owner's decision, 2026-12-09). */
export const PAY_LINK_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * A client who opened the bank's page near the end is not released while she
 * pays: the hour is held this long after her latest `payment/checkout` (the
 * same 30 minutes the web's own release waits).
 */
export const PAY_LINK_CHECKOUT_GRACE_MS = 30 * 60 * 1000;

/** The roles that make a booking at the desk, the only ones that get a link. */
export { DESK_ROLES };

export type PayLinkRow = {
  status: string | null;
  payment_status: string | null;
  amount_paid_eur: number | string | null;
  created_by_role: string | null;
  location: string | null;
  tier_id: string | null;
  date: string | null;
  time: string | null;
};

export type PayLinkProblem =
  /** Not `pending`: a confirmed, cancelled or draft booking has no link. */
  | "not_open"
  /** It already holds money. */
  | "already_paid"
  /** Made by the web form or by nobody: those have their own flow. */
  | "not_desk"
  /** Only the centre (owner's decision, 2026-12-09): other places price differently. */
  | "not_centre"
  /** No session type, so no price the checkout could charge. */
  | "no_tier"
  /** No day or hour, or the session has already begun. */
  | "past";

/**
 * Why this booking cannot be given a payment link, or null when it can. The
 * first that applies, in the order of the type above.
 */
export function payLinkProblem(
  row: PayLinkRow,
  now: Date,
): PayLinkProblem | null {
  if (row.status !== "pending") return "not_open";
  if (holdsMoney(row)) return "already_paid";
  if (!(DESK_ROLES as readonly string[]).includes(row.created_by_role ?? "")) {
    return "not_desk";
  }
  if (row.location !== "centro") return "not_centre";
  if (!row.tier_id) return "no_tier";
  const start = sessionStartsAt(row.date, row.time);
  if (!start || start.getTime() <= now.getTime()) return "past";
  return null;
}

/**
 * Until when a link made at `now` works: 24 hours, or the start of the
 * session when that comes first (a link must not outlive the hour it pays).
 * Null for a session that has already begun.
 */
export function payLinkExpiry(now: Date, sessionStart: Date): Date | null {
  if (sessionStart.getTime() <= now.getTime()) return null;
  return new Date(
    Math.min(now.getTime() + PAY_LINK_TTL_MS, sessionStart.getTime()),
  );
}

export type PayLinkEvent = {
  channel: string | null;
  event: string | null;
  created_at: string | null;
  payload: unknown;
};

/** The expiry a `payment_link` entry carries, as an instant, or null. */
function expiryOf(payload: unknown): number | null {
  if (typeof payload !== "object" || payload === null) return null;
  const raw = (payload as { expiresAt?: unknown }).expiresAt;
  if (typeof raw !== "string") return null;
  const at = Date.parse(raw);
  return Number.isNaN(at) ? null : at;
}

/**
 * When the hour of a link booking may be released, or null when it has no
 * link (the cron then leaves it alone). It is the LATEST expiry any of its
 * links has, pushed back to `PAY_LINK_CHECKOUT_GRACE_MS` after the newest
 * checkout opened for it when that is later, so a client at the bank is not
 * released mid-payment.
 */
export function payLinkDeadline(
  events: readonly PayLinkEvent[],
  /**
   * When the session starts now. A link never outlives the hour it pays
   * (`payLinkExpiry` caps it when it is made), but the team may bring the
   * session forward afterwards: the hour is then held only until the new
   * start, not until the old link's 24 hours. Null or absent: no cap.
   */
  sessionStart: Date | null = null,
): Date | null {
  let expiry: number | null = null;
  let checkout: number | null = null;
  for (const entry of events) {
    if (entry.channel !== "payment") continue;
    if (entry.event === "payment_link") {
      const at = expiryOf(entry.payload);
      if (at !== null && (expiry === null || at > expiry)) expiry = at;
    } else if (entry.event === "checkout") {
      const at = entry.created_at ? Date.parse(entry.created_at) : NaN;
      if (!Number.isNaN(at) && (checkout === null || at > checkout)) {
        checkout = at;
      }
    }
  }
  if (expiry === null) return null;
  if (sessionStart && sessionStart.getTime() < expiry) {
    expiry = sessionStart.getTime();
  }
  const held = checkout === null ? 0 : checkout + PAY_LINK_CHECKOUT_GRACE_MS;
  return new Date(Math.max(expiry, held));
}

/**
 * What the Redsys order `orderId` was opened to charge, in euros, read from
 * its `payment/checkout` entry (`payload.orderId`, `payload.amountEur`, written
 * by the checkout for every order it opens), or null when the history has no
 * such entry or it carries no usable amount.
 *
 * A booking the team made keeps the price of its place until money arrives
 * (the checkout does not rewrite it for a link): the webhook judges the
 * payment against THIS figure and writes it as the booking's price, so the
 * client is never left owing the difference between the online price she was
 * shown and the centre's.
 */
export function checkoutChargeOf(
  entries: readonly { event: string | null; payload: unknown }[],
  orderId: string,
): number | null {
  for (const entry of entries) {
    if (entry.event !== "checkout") continue;
    const payload = entry.payload;
    if (typeof payload !== "object" || payload === null) continue;
    const { orderId: opened, amountEur } = payload as {
      orderId?: unknown;
      amountEur?: unknown;
    };
    if (opened !== orderId) continue;
    const amount = Number(amountEur);
    if (
      typeof amountEur === "number" &&
      Number.isFinite(amount) &&
      amount > 0
    ) {
      return Math.round(amount * 100) / 100;
    }
  }
  return null;
}
