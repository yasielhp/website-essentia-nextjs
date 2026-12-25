import { getAdminClient } from "@/lib/insforge-admin";
import { holdsMoney } from "@/lib/payments/checkout-order";
import { fullPaymentCharge } from "@/lib/payments/amounts";
import { eurosToCents } from "@/lib/coupons/rules";
import { readPaymentSettings } from "@/lib/settings/app-settings";
import { serviceNameIn, type ServiceLocale } from "@/lib/services/service-name";
import { verifyPayToken } from "./pay-token";
import { payLinkProblem } from "./payment-link";
import { announcedMinutes } from "@/lib/session-types/announced";

/**
 * What the PAYMENT PAGE of a payment link shows (point 2.5 of the corrections):
 * the page the client opens from the link the team sent her over WhatsApp
 * (`/booking/pay/<token>`, `/es/reserva/pagar/<token>`). SERVER ONLY, and READ
 * ONLY: it names `bookings` and `service_tiers` only to select from them.
 *
 * The page is public and the token is the only thing that opens it, so:
 *  - A token that is missing, forged, signed for another purpose, expired or
 *    for a booking that is not there is ONE answer, `invalid`, whatever the
 *    cause: nothing tells a stranger which of them it was.
 *  - Nothing about the client leaves this module except what the page needs,
 *    and only after the token verified for that exact booking. Her first name
 *    greets her. Her address, phone, full name and the description of the
 *    session travel only inside `checkout`, because the page hands exactly
 *    that to `POST /api/checkout/booking-session`, where they feed the
 *    Redsys form and the success address and never the price.
 *  - The total is computed HERE the way the checkout computes it
 *    (`fullPaymentCharge` over the session type's web price and the payment
 *    settings, to whole cents with `eurosToCents`), and the page sends that
 *    figure back as `expectedChargeCents`: the checkout refuses a link payment
 *    whose total differs, so she is never charged a total she was not shown.
 *    The booking carries no coupon (a desk booking cannot), so there is no
 *    coupon term in it; if one ever did, the totals would differ and the
 *    checkout would answer `changed`, which the page turns into «reload».
 *  - Nothing here is logged but a fixed line: never a name, address, phone or
 *    database text.
 *
 * It decides nothing the checkout does not decide again: this is what she is
 * SHOWN, and the checkout judges the booking, the token and the price at the
 * moment of paying.
 */

/** The languages of the site's own addresses. */
export type PayLocale = ServiceLocale;

/** What the checkout needs from the client, and nothing else. */
export type PayCheckoutData = {
  email: string;
  /** First and last name, for the card statement's customer. */
  name: string;
  phone: string | null;
  /** The treatment's name in her language, as the form's own request sends it. */
  description: string;
  /** The day, `YYYY-MM-DD`. */
  date: string;
  /** The Canary wall clock, `HH:MM`. */
  time: string;
};

export type PayPageReady = {
  state: "ready";
  /** The token the page was opened with, verified for `bookingId`. */
  token: string;
  bookingId: string;
  /** The service's name in her language (`serviceNameIn`). */
  treatment: string;
  /** The session type's own label (`service_tiers.label`), when it has one. */
  sessionType: string | null;
  minutes: number | null;
  /** The day, `YYYY-MM-DD` (the Canary day, never converted). */
  dateIso: string;
  /** The Canary wall clock, `HH:MM` (never converted). */
  time: string;
  /** The session type's web price, whole cents. */
  listCents: number;
  /** The percentage the centre gives for paying online (0 when none). */
  onlineDiscountPercent: number;
  /** What the checkout will charge, whole cents: the figure she is shown. */
  totalCents: number;
  firstName: string;
  /** The language the page is in: the bank's return addresses are written in it. */
  locale: "en" | "es";
  /** Until when the link works, UTC with milliseconds. */
  expiresAt: string;
  checkout: PayCheckoutData;
};

export type PayPageData =
  /** Missing, forged, expired or unknown: one answer for every cause. */
  | { state: "invalid" }
  /** The booking holds money already: nothing to pay. */
  | { state: "paid" }
  /** Cancelled, or no longer waiting for its payment, or with nothing to price. */
  | { state: "closed" }
  /**
   * The token is fine but the booking could not be read (the database did not
   * answer). Not «invalid»: telling her the link is dead would be false. Only
   * ever answered after the token verified.
   */
  | { state: "unavailable" }
  | PayPageReady;

type BookingRow = {
  id: string;
  service_id: string | null;
  service_title: string | null;
  tier_id: string | null;
  status: string | null;
  payment_status: string | null;
  amount_paid_eur: number | string | null;
  date: string | null;
  time: string | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  created_by_role: string | null;
  location: string | null;
};

type TierRow = {
  service_id: string | null;
  label: string | null;
  duration_minutes: number | string | null;
  announced_minutes?: number | string | null;
  price_eur: number | string | null;
  price_center_eur: number | string | null;
};

const BOOKING_COLUMNS =
  "id, service_id, service_title, tier_id, status, payment_status, amount_paid_eur, date, time, first_name, last_name, email, phone, created_by_role, location";
const TIER_COLUMNS =
  "service_id, label, duration_minutes, announced_minutes, price_eur, price_center_eur";

const text = (value: string | null | undefined): string =>
  typeof value === "string" ? value.trim() : "";

/**
 * What the page shows for the link in `token`, at `now`, in `locale` (the
 * language of the address she opened: it decides the service's name). Never
 * throws.
 */
export async function loadPayPage(
  token: unknown,
  now: Date = new Date(),
  locale: PayLocale = "en",
): Promise<PayPageData> {
  let claim: ReturnType<typeof verifyPayToken>;
  try {
    claim = verifyPayToken(token, now);
  } catch {
    // No signing secret: every link is unusable until it is set, and the
    // answer cannot tell her anything more than «try again later».
    console.error("[pay page] the token could not be checked");
    return { state: "unavailable" };
  }
  if (!claim || typeof token !== "string") return { state: "invalid" };

  try {
    const db = getAdminClient().database;

    const booked = await db
      .from("bookings")
      .select(BOOKING_COLUMNS)
      .eq("id", claim.bookingId)
      .maybeSingle();
    if (booked.error) {
      console.error("[pay page] the booking could not be read");
      return { state: "unavailable" };
    }
    const booking = booked.data as BookingRow | null;
    // A token for a booking that is gone is the same answer as a forged one.
    if (!booking) return { state: "invalid" };

    // The checkout's own order: cancelled, then money held, then not waiting.
    if (booking.status === "cancelled") return { state: "closed" };
    if (holdsMoney(booking)) return { state: "paid" };
    if (booking.status !== "pending") return { state: "closed" };
    // The link's own rule, asked again of the booking as it is now (the
    // checkout asks it too): the team may have moved it off the centre or
    // brought the session forward since the link was made.
    if (payLinkProblem(booking, now) !== null) return { state: "closed" };
    if (!booking.tier_id) return { state: "closed" };

    const priced = await db
      .from("service_tiers")
      .select(TIER_COLUMNS)
      .eq("id", booking.tier_id)
      .maybeSingle();
    if (priced.error) {
      console.error("[pay page] the session type could not be read");
      return { state: "unavailable" };
    }
    const tier = priced.data as TierRow | null;
    if (!tier) return { state: "closed" };
    if (
      booking.service_id &&
      tier.service_id &&
      booking.service_id !== tier.service_id
    ) {
      return { state: "closed" };
    }

    // The web price, as the checkout reads it: nothing to charge means
    // nothing to show.
    const listEur = Number(tier.price_eur ?? tier.price_center_eur ?? 0);
    if (!Number.isFinite(listEur) || listEur <= 0) return { state: "closed" };

    const date = text(booking.date).slice(0, 10);
    const timeMatch = /^(\d{1,2}):(\d{2})/.exec(text(booking.time));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !timeMatch) {
      return { state: "closed" };
    }
    const time = `${timeMatch[1]!.padStart(2, "0")}:${timeMatch[2]}`;

    const settings = await readPaymentSettings();
    const { chargeEur } = fullPaymentCharge(listEur, settings);
    const listCents = eurosToCents(listEur);
    const totalCents = eurosToCents(chargeEur);

    const treatment = serviceNameIn(locale, {
      id: booking.service_id ?? tier.service_id,
      title: booking.service_title,
    });

    return {
      state: "ready",
      token,
      bookingId: booking.id,
      treatment,
      sessionType: text(tier.label) || null,
      minutes: announcedMinutes(tier),
      dateIso: date,
      time,
      listCents,
      onlineDiscountPercent: settings.fullPaymentDiscountPercent,
      totalCents,
      firstName: text(booking.first_name),
      locale,
      expiresAt: claim.expiresAt.toISOString(),
      checkout: {
        email: text(booking.email),
        name: [text(booking.first_name), text(booking.last_name)]
          .filter(Boolean)
          .join(" "),
        phone: text(booking.phone) || null,
        description: treatment,
        date,
        time,
      },
    };
  } catch {
    console.error("[pay page] the booking could not be loaded");
    return { state: "unavailable" };
  }
}
