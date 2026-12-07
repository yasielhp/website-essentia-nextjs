import { type NextRequest, NextResponse } from "next/server";
import { getAdminClient } from "@/lib/insforge-admin";
import { getRedsysProvider } from "@/lib/payments";
import { getAppUrl } from "@/lib/env";
import { createRateLimiter } from "@/lib/campaigns/rate-limit";
import { callerOf } from "@/lib/health";
import { findGiftableTier } from "@/lib/gifts/catalog";
import { giftOrderId } from "@/lib/gifts/orders";
import { giftPurchaseSchema } from "@/lib/gifts/schema";
import { giftReturnUrls } from "@/lib/gifts/urls";
import { giftsOnSale } from "@/lib/gifts/switch";

/**
 * Starts the payment for a gift card bought on the public site.
 *
 * Anonymous by nature, so it trusts nothing but the session type's id: the
 * price is read from `service_tiers` on the server (never from the body), only
 * for a session type that can be given right now (`findGiftableTier`: active,
 * its service on offer, its treatment shown), and is copied onto the order, so
 * a price changed afterwards cannot alter what this client is charged. The
 * whole price: no online discount, no coupon, no bonus on a gift. The body
 * also says the price she was shown (`expectedPriceCents`); when the price of
 * the day is another one the order is refused (409 `price_changed`), the
 * structural form of "never charge a total she did not see".
 *
 * The order is written `pending` with the bank's order number BEFORE the client
 * reaches the bank; the webhook completes it (`handleGiftPaid`).
 *
 * The response is the Redsys form and nothing else (the same shape as the
 * bonus checkout's); the order is not echoed back. The names and emails in the
 * body are two people's personal data, the recipient's given by somebody else:
 * they are never logged.
 */

/** Orders one caller may start in ten minutes (a brake, in memory). */
const ORDERS_PER_CALLER = 10;
const TEN_MINUTES_MS = 10 * 60_000;
const brake = createRateLimiter({
  max: ORDERS_PER_CALLER,
  windowMs: TEN_MINUTES_MS,
});

/** A write that failed because a UNIQUE constraint said no (`23505`). */
const isDuplicate = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  (error as { code?: unknown }).code === "23505";

/** Tries to get an order number this many times before giving up. */
const ORDER_NUMBER_ATTEMPTS = 3;

export async function POST(req: NextRequest) {
  // Before anything is read: while the switch is off nothing can be bought, and
  // a direct call does not even reach the body or the database.
  if (!giftsOnSale()) {
    return NextResponse.json({ error: "gifts_not_on_sale" }, { status: 404 });
  }

  const provider = getRedsysProvider();
  if (!provider) {
    return NextResponse.json(
      { error: "Redsys not configured" },
      { status: 500 },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }
  const parsed = giftPurchaseSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }
  const input = parsed.data;

  // Per CALLER, never per address (anybody could spend a stranger's turn by
  // typing her address). No address to count (no proxy in front: local
  // development) means no limit, as in the other public paths.
  const caller = callerOf(req.headers.get("x-forwarded-for"));
  if (caller && !brake.take(caller)) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const db = getAdminClient().database;

  const tier = await findGiftableTier(db, input.tierId);
  if (tier === "failed") {
    console.error("[gift-session] could not read the treatment");
    return NextResponse.json({ error: "order_failed" }, { status: 500 });
  }
  if (!tier) {
    return NextResponse.json({ error: "not_giftable" }, { status: 400 });
  }
  // The price she was shown must be the price she is charged: Settings can
  // change it while her page is open, and a new figure is never charged
  // without her seeing it. Judged before anything is written; the page, which
  // is read live on every visit, shows the new price on a reload.
  if (tier.priceCents !== input.expectedPriceCents) {
    return NextResponse.json({ error: "price_changed" }, { status: 409 });
  }

  // The order, with the bank's number written WITH the row: the webhook finds
  // the card by it, and there is never a card without one. The treatment's
  // name, length and price are copied: what was bought is what was charged.
  let orderRowId: string | null = null;
  let orderNumber = "";
  for (let attempt = 0; attempt < ORDER_NUMBER_ATTEMPTS; attempt++) {
    orderNumber = giftOrderId();
    const { data, error } = await db
      .from("gift_cards")
      .insert([
        {
          status: "pending",
          tier_id: tier.tierId,
          service_id: tier.serviceId,
          treatment_name: tier.name,
          treatment_minutes: tier.minutes,
          price_cents: tier.priceCents,
          sender_name: input.senderName,
          sender_email: input.senderEmail.toLowerCase(),
          recipient_name: input.recipientName,
          recipient_email: input.recipientEmail.toLowerCase(),
          message: input.message ? input.message : null,
          deliver_on: input.deliverOn,
          locale: input.locale,
          redsys_order: orderNumber,
        },
      ])
      .select("id")
      .single();
    orderRowId = (data as { id: string } | null)?.id ?? null;
    if (orderRowId) break;
    // Only a clash of order numbers is worth another number; anything else
    // (the table missing, the database down) is not.
    if (!isDuplicate(error)) break;
  }
  if (!orderRowId) {
    console.error("[gift-session] could not create the order");
    return NextResponse.json({ error: "order_failed" }, { status: 500 });
  }

  try {
    const urls = giftReturnUrls(input.locale);
    const description =
      input.locale === "es"
        ? `Tarjeta regalo - ${tier.name}`
        : `Gift card - ${tier.name}`;
    const formData = provider.buildFormData({
      amount: tier.priceCents,
      orderId: orderNumber,
      currency: "978", // EUR
      description,
      successUrl: urls.success,
      // Whether the client cancels or the bank refuses, they land back on the
      // gifts page, ready to try again.
      cancelUrl: urls.cancel,
      customerEmail: input.senderEmail,
      customerName: input.senderName,
      metadata: { notifyUrl: `${getAppUrl()}/api/webhooks/redsys` },
    });
    return NextResponse.json(formData);
  } catch {
    // The form could not be built: the order never reached the bank.
    await db
      .from("gift_cards")
      .update({ status: "failed", updated_at: new Date().toISOString() })
      .eq("id", orderRowId)
      .eq("status", "pending");
    console.error("[gift-session] could not build the payment form");
    return NextResponse.json({ error: "order_failed" }, { status: 500 });
  }
}
