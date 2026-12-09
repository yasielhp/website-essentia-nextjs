import type { createPaymentLink } from "@/actions/payment-link";
import {
  formatMediumDate,
  formatTimeOfDay,
  type SupportedLocale,
} from "@/utils/format";

/**
 * What the screens do with the server's answer about a payment link (point 2.5
 * of the corrections): which sentence an error gets, and how a deadline reads.
 * Pure, so both screens (the new booking and the booking's own page) say the
 * same thing and a test can run every answer through it.
 *
 * The types come from the action itself (`createPaymentLink`), type-only, so a
 * browser module never imports a server module's code.
 */

export type PayLinkReply = Awaited<ReturnType<typeof createPaymentLink>>;
export type PayLinkIssued = Extract<PayLinkReply, { ok: true }>;
/** Every error a link can come back with, `session` (the token) included. */
export type PayLinkError = Extract<PayLinkReply, { ok: false }>["error"];

/**
 * One entry per error the server can give: adding one there is a compile error
 * here until it is listed, and the messages test then asks for its words in
 * both languages (`dashboard.bookings.payLink.errors.<key>`).
 */
const KNOWN_ERRORS = {
  invalid: true,
  not_found: true,
  forbidden: true,
  failed: true,
  session: true,
  not_open: true,
  already_paid: true,
  not_desk: true,
  not_centre: true,
  no_tier: true,
  past: true,
} satisfies Record<PayLinkError, true>;

export const PAY_LINK_ERROR_KEYS = Object.keys(KNOWN_ERRORS) as PayLinkError[];

/** An error as a key with words; anything unknown is the generic failure. */
export function payLinkErrorKey(error: unknown): PayLinkError {
  return typeof error === "string" &&
    (PAY_LINK_ERROR_KEYS as readonly string[]).includes(error)
    ? (error as PayLinkError)
    : "failed";
}

export type PayLinkOutcome =
  | { kind: "issued"; link: PayLinkIssued }
  | { kind: "error"; error: PayLinkError };

/**
 * The answer as the screens read it: a link with an address and a deadline, or
 * an error with its key. A reply that is missing, damaged or of a shape nobody
 * promised is the generic failure, never a link with nothing in it.
 */
export function payLinkOutcome(reply: unknown): PayLinkOutcome {
  if (typeof reply === "object" && reply !== null) {
    const r = reply as Record<string, unknown>;
    if (
      r.ok === true &&
      typeof r.url === "string" &&
      r.url !== "" &&
      typeof r.expiresAt === "string" &&
      !Number.isNaN(Date.parse(r.expiresAt))
    ) {
      return { kind: "issued", link: reply as PayLinkIssued };
    }
    if (r.ok === false)
      return { kind: "error", error: payLinkErrorKey(r.error) };
  }
  return { kind: "error", error: "failed" };
}

/** Asks for a link and never throws: a call that blows up is `failed`. */
export async function requestPayLink(
  call: () => Promise<unknown>,
): Promise<PayLinkOutcome> {
  try {
    return payLinkOutcome(await call());
  } catch {
    return { kind: "error", error: "failed" };
  }
}

/**
 * An instant as the centre's clock reads it, in the dashboard's language: the
 * day and the time, in Atlantic/Canary whatever the browser's zone. Null when
 * the instant cannot be read.
 */
export function deadlineParts(
  iso: string | null | undefined,
  locale: SupportedLocale,
): { date: string; time: string } | null {
  if (!iso || Number.isNaN(Date.parse(iso))) return null;
  return {
    date: formatMediumDate(iso, locale),
    time: formatTimeOfDay(iso, locale),
  };
}
