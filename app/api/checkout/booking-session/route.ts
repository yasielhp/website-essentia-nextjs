import { type NextRequest, NextResponse } from "next/server";
import { getAdminClient } from "@/lib/insforge-admin";
import { getRedsysProvider } from "@/lib/payments";
import { getAppUrl } from "@/lib/env";
import { fullPaymentCharge } from "@/lib/payments/amounts";
import { readPaymentSettings } from "@/lib/settings/app-settings";
import { ALREADY_PAID, holdsMoney } from "@/lib/payments/checkout-order";
import { recordBookingEvent } from "@/lib/booking-events/record";
import { formatPrice } from "@/utils/format";
import { CLAIM_COOKIE, holdsClaim } from "@/lib/bookings/draft-claim";
import { payTokenIsFor, payUrl } from "@/lib/bookings/pay-token";
import { payLinkProblem } from "@/lib/bookings/payment-link";
import {
  couponHistory,
  forwardedIp,
  guardCoupon,
  invalidExpectation,
  lostWrite,
  parseExpectedCharge,
  scheduleStaleUseRelease,
  resolveCheckoutCoupon,
} from "@/lib/coupons/checkout-coupon";

type CheckoutBody = {
  bookingId: string;
  /**
   * Sent by forms built before 2026-11-24. NEVER read: the session type, and
   * so the price, are the booking's own (`bookings.tier_id`).
   */
  tierId?: unknown;
  email?: string;
  name?: string;
  description?: string;
  date?: string;
  time?: string;
  phone?: string;
  /**
   * Sent by forms built before 2026-11-24, which offered a deposit. Never read
   * for the amount: whatever it says, the whole price is charged.
   */
  paymentMode?: unknown;
  /**
   * What the payment step says it showed, in whole cents; sent only when a
   * coupon is in play, and ALWAYS with a payment link. Absent means no check
   * (never with a link). Never a price: it is compared with the one the server
   * computes, and a difference opens nothing (`checkout-coupon.ts`, "THE PRICE
   * SHE WAS SHOWN").
   */
  expectedChargeCents?: unknown;
  /**
   * The payment link the team sent for a booking it made «pendiente de pago»
   * (`app/lib/bookings/pay-token.ts`): what lets someone who is not the
   * browser that wrote the booking open its payment. Checked for exactly this
   * booking id. Never a price, never a way to change the booking.
   */
  payToken?: unknown;
  /**
   * With a payment link only: the language of its page, so the bank's return
   * addresses are in it. Anything but `es` is English.
   */
  locale?: unknown;
};

/**
 * Creates a Redsys checkout for a booking.
 *
 * The amount is resolved from `service_tiers` and `app_settings.payments` on
 * the server and never from the request body. Trusting a client-supplied
 * `amountEur` allowed paying an arbitrary amount — one cent — for any service.
 * And the session type is the BOOKING's (`bookings.tier_id`), never the
 * request's: a `tierId` in the body let a booking for Lume (165 €) be paid as
 * Espira (70 €), and a booking taken at the desk at the suite price be
 * rewritten to the web price by its id.
 *
 * A checkout opens only on a booking of the public form that is waiting for
 * its payment (`pending`: not a draft, which holds no hour, not one taken at
 * the desk, which is `confirmed`), and only for the browser that wrote it: it
 * must hold the booking's claim (`draft-claim.ts`, a signed httpOnly cookie).
 * THE ONE OTHER WAY IN is the payment link of a booking the team made
 * «pendiente de pago» (`pay-token.ts`, 24 hours at most): a signed token for
 * that booking id, with `expectedChargeCents` REQUIRED so nobody is ever
 * charged a total they were not shown. It is not a claim: the token lets the
 * holder pay and nothing else (a claim also releases the booking and applies a
 * coupon, and a link sent over WhatsApp must do neither).
 *
 * Only the whole price is charged (since 2026-11-24 there is no deposit). A
 * page still open on the old form may ask for `paymentMode: "deposit"`: it is
 * not refused, it is charged the whole price like everybody else, and the bank
 * page shows that amount before the client pays anything. No request can open
 * a partial charge.
 *
 * The coupon is the BOOKING's too (the one its payment step put on the
 * booking), never a code in the body: `resolveCheckoutCoupon`
 * (`app/lib/coupons/checkout-coupon.ts`) judges it again, takes its use with
 * the database function and hands back the charge, or says why no payment
 * opens. Everything about coupons lives there; this route only prices, writes
 * the order and the price, and records it. It never names the column, the use
 * table or the function itself.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The answer to a browser that did not write this booking. */
const NOT_YOURS = "not_yours";
/** The answer to a booking that is not waiting for its payment. */
const NOT_OPEN = "not_open";

export async function POST(req: NextRequest) {
  const provider = getRedsysProvider();
  if (!provider) {
    return NextResponse.json(
      { error: "Redsys not configured" },
      { status: 500 },
    );
  }

  let body: CheckoutBody;
  try {
    body = (await req.json()) as CheckoutBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { bookingId, email, name, description, date, time, phone } = body;

  if (typeof bookingId !== "string" || !UUID.test(bookingId)) {
    return NextResponse.json(
      { error: "bookingId is required" },
      { status: 400 },
    );
  }

  // What she says she was shown: absent, or a positive whole number of cents.
  // Anything else is refused now, before anything is read: a malformed
  // expectation must not read as "no expectation" and drop the guard.
  const expectation = parseExpectedCharge(body.expectedChargeCents);
  if (expectation.kind === "invalid") {
    const refused = invalidExpectation();
    return NextResponse.json(refused.body, { status: refused.status });
  }

  // Only the browser that wrote this booking may open its payment, or whoever
  // the team sent its payment link to.
  const holdsBooking = holdsClaim(
    req.cookies.get(CLAIM_COOKIE)?.value,
    bookingId,
  );
  // One clock for the whole judgement of a link: its token's expiry and the
  // booking's own rule below are read at the same instant.
  const now = new Date();
  const holdsLink =
    !holdsBooking && payTokenIsFor(body.payToken, bookingId, now);
  if (!holdsBooking && !holdsLink) {
    return NextResponse.json(
      { error: "This booking was not started here", code: NOT_YOURS },
      { status: 403 },
    );
  }
  // A link pays the total its page showed or nothing: the total is checked
  // against the one the server computes before anything is reserved.
  if (holdsLink && expectation.kind !== "cents") {
    const refused = invalidExpectation();
    return NextResponse.json(refused.body, { status: refused.status });
  }

  const db = getAdminClient().database;

  const { data: bookingRow } = await db
    .from("bookings")
    .select(
      "id, service_id, tier_id, status, payment_status, amount_paid_eur, stripe_session_id, created_by_role, location, date, time",
    )
    .eq("id", bookingId)
    .maybeSingle();

  const booking = bookingRow as {
    id: string;
    service_id: string | null;
    tier_id: string | null;
    status: string | null;
    payment_status: string | null;
    amount_paid_eur: number | string | null;
    stripe_session_id: string | null;
    created_by_role: string | null;
    location: string | null;
    date: string | null;
    time: string | null;
  } | null;
  if (!booking) {
    return NextResponse.json({ error: "Booking not found" }, { status: 404 });
  }
  // An unpaid booking is released after thirty minutes; a client who comes
  // back to the bank after that must not pay for a slot that is gone.
  if (booking.status === "cancelled") {
    return NextResponse.json(
      { error: "Booking is no longer open" },
      { status: 409 },
    );
  }
  // Paid already: a second checkout would charge the client twice. The form
  // reads the code and shows the booking as paid.
  if (holdsMoney(booking)) {
    return NextResponse.json(
      { error: "Booking is already paid", code: ALREADY_PAID },
      { status: 409 },
    );
  }
  // Waiting for its payment, and nothing else: a draft holds no hour (its
  // confirmation failed or never happened) and a booking taken at the desk is
  // `confirmed` and priced at the counter.
  if (booking.status !== "pending") {
    return NextResponse.json(
      { error: "Booking is not waiting for a payment", code: NOT_OPEN },
      { status: 409 },
    );
  }
  // A link pays the booking it was made for AS IT STILL IS: the token only
  // says which booking, and the team may have changed it since (moved it to a
  // hotel room, which is priced differently, or brought the session forward
  // so it has begun). The same rule that let the team make the link is asked
  // again here, at the moment of paying: made at the desk, at the centre,
  // with a session type, and before the session starts.
  if (holdsLink && payLinkProblem(booking, now) !== null) {
    return NextResponse.json(
      { error: "Booking is not waiting for a payment", code: NOT_OPEN },
      { status: 409 },
    );
  }
  if (!booking.tier_id) {
    return NextResponse.json({ error: "Tier not found" }, { status: 404 });
  }

  const { data: tierRow } = await db
    .from("service_tiers")
    .select("service_id, price_eur, price_center_eur")
    .eq("id", booking.tier_id)
    .maybeSingle();

  const tier = tierRow as {
    service_id: string | null;
    price_eur: number | null;
    price_center_eur: number | null;
  } | null;

  if (!tier) {
    return NextResponse.json({ error: "Tier not found" }, { status: 404 });
  }

  if (
    booking.service_id &&
    tier.service_id &&
    booking.service_id !== tier.service_id
  ) {
    return NextResponse.json(
      { error: "Tier does not belong to this booking's service" },
      { status: 400 },
    );
  }

  // Paying online means the web price, which already carries whatever
  // discount the dashboard set against the centre price.
  const listPriceEur = Number(tier.price_eur ?? tier.price_center_eur ?? 0);
  if (!Number.isFinite(listPriceEur) || listPriceEur <= 0) {
    return NextResponse.json(
      { error: "Tier has no price configured" },
      { status: 400 },
    );
  }

  // The ordinary charge (the online price, no coupon), read ONCE: the figure
  // the expectation is compared with and the one charged when no coupon is
  // taken are the same read, so a setting edited between the two cannot make
  // the guard compare one number and the order open for another. Asked lazily:
  // an order that takes a coupon never reads the settings, as before.
  let ordinaryRead: Promise<{
    chargeEur: number;
    finalPriceEur: number;
  }> | null = null;
  const ordinaryCharge = () =>
    (ordinaryRead ??= readPaymentSettings().then((settings) =>
      fullPaymentCharge(listPriceEur, settings),
    ));

  // The booking's coupon, if it carries one. The claim was verified at the top
  // of this route (`holdsClaim`), so the booking is this browser's own and the
  // judge may leave its own use out of its counts. A coupon that no longer
  // works, a use somebody else took, anything that could not be read: no
  // payment is opened and the answer says why (see the module).
  const plan = await resolveCheckoutCoupon({
    db,
    bookingId,
    tierId: booking.tier_id,
    serviceId: tier.service_id ?? booking.service_id,
    priceEur: tier.price_eur ?? tier.price_center_eur,
    // Who is asking, for the brake on taking a coupon's use (never the
    // address of the booking): the head of `x-forwarded-for`.
    ip: forwardedIp(req.headers.get("x-forwarded-for")),
    ...(expectation.kind === "cents"
      ? {
          expect: {
            chargeCents: expectation.cents,
            ordinaryChargeCents: async () =>
              Math.round((await ordinaryCharge()).chargeEur * 100),
          },
        }
      : {}),
  });
  if (plan.kind === "stop") {
    return NextResponse.json(plan.body, { status: plan.status });
  }
  const { coupon, guard } = plan;

  // The judge's charge for a coupon, in whole cents, else the ordinary price.
  const { chargeEur, finalPriceEur } = coupon
    ? {
        chargeEur: coupon.chargeCents / 100,
        finalPriceEur: coupon.chargeCents / 100,
      }
    : await ordinaryCharge();

  const appUrl = getAppUrl();
  // Somebody paying by link comes back from the bank to the page of the link
  // (still valid until its own expiry, so she can try again), and to the
  // confirmation in her language; the web form's return stays as it was.
  const linkLocale = body.locale === "es" ? "es" : "en";
  // A NEW order every time (see `checkout-order.ts`).
  const formData = provider.buildFormData({
    amount: coupon ? coupon.chargeCents : Math.round(chargeEur * 100), // Redsys expects cents
    currency: "978", // EUR
    description: description || "Booking",
    successUrl:
      `${appUrl}${holdsLink && linkLocale === "es" ? "/es" : ""}/booking/confirmation?bookingId=${bookingId}` +
      `&description=${encodeURIComponent(description || "")}` +
      (date ? `&date=${encodeURIComponent(date)}` : "") +
      (time ? `&time=${encodeURIComponent(time)}` : "") +
      (phone ? `&phone=${encodeURIComponent(phone)}` : ""),
    cancelUrl: holdsLink
      ? payUrl(appUrl, linkLocale, String(body.payToken))
      : `${appUrl}/booking?payment=cancel&bookingId=${bookingId}`,
    customerEmail: email || undefined,
    customerName: name || undefined,
    metadata: { notifyUrl: `${appUrl}/api/webhooks/redsys` },
  });

  // Store the Redsys order id so the notification can be matched to the booking.
  // The column is still called `stripe_session_id` for historical reasons;
  // renaming it needs a migration, so it stays as-is for now.
  // Conditioned on the booking still holding no money: a payment notified
  // between the read above and this write keeps its order and its price. And,
  // once the database has coupons, on the booking still carrying the coupon
  // this price was made for (or none): an apply, a swap or a removal in
  // another tab matches no row, so the price written is never one for a
  // coupon the booking no longer holds.
  const { data: opened, error: openError } = await guardCoupon(
    db
      .from("bookings")
      .update({
        stripe_session_id: formData.orderId,
        // A booking the team made keeps the price of the place it was made
        // for (the centre's) until money arrives: a client who leaves the bank
        // and pays at the counter instead must be charged that price, not the
        // online one. The webhook writes the price this order charged, and the
        // mode, when the payment lands (`checkoutChargeOf`, from the history
        // entry written below). A link is always a desk booking
        // (`payLinkProblem` above).
        ...(holdsLink
          ? {}
          : {
              // Always "full": a draft written by an old form may say
              // "deposit", and this is the write that decides what the
              // booking is.
              payment_mode: "full",
              price_eur: finalPriceEur,
            }),
      })
      .eq("id", bookingId)
      .eq("status", "pending")
      .in("payment_status", ["pending", "failed"]),
    guard,
  ).select("id");
  if (((opened ?? []) as unknown[]).length === 0) {
    // Without the coupons' column nothing changed here: no row means paid.
    if (guard.kind === "none") {
      return NextResponse.json(
        { error: "Booking is already paid", code: ALREADY_PAID },
        { status: 409 },
      );
    }
    // With it, no row is also a booking that changed under this call, and a
    // write the database refused is not "paid": the step is told which.
    if (openError) {
      return NextResponse.json(
        { error: "try_again", code: "try_again" },
        { status: 503 },
      );
    }
    const lost = await lostWrite(db, bookingId);
    return NextResponse.json(lost.body, { status: lost.status });
  }
  // The booking is priced without a coupon now: a use left by an earlier
  // order's coupon stops counting. After the write, never before: while the
  // price was still the discounted one, the use had to keep counting. And off
  // her path: it is handed to `after()` and nothing below waits for it.
  scheduleStaleUseRelease(db, bookingId, guard);

  // Every order opened, in the history: `stripe_session_id` keeps only the
  // last, and a payment that arrives on an earlier one (a second tab) must
  // still find its booking. With a coupon, the line says which and how much,
  // and the payload carries the numbers the use was reserved with (never the
  // coupon's name, who it is for or its limits).
  const history = couponHistory(coupon);
  await recordBookingEvent({
    bookingId,
    channel: "payment",
    event: "checkout",
    actorRole: "anonymous",
    summary: `Pago iniciado · ${formatPrice(chargeEur, "es")} · pedido ${formData.orderId}${history.summary}`,
    providerId: formData.orderId,
    payload: {
      orderId: formData.orderId,
      amountEur: chargeEur,
      ...history.payload,
    },
  });

  return NextResponse.json(formData);
}
