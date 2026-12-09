import { NextRequest, NextResponse } from "next/server";
import { getAdminClient } from "@/lib/insforge-admin";
import {
  GIFT_FIELDS,
  isCardDue,
  sendCard,
  sendReceipt,
  type GiftRow,
} from "@/lib/gifts/delivery";
import {
  DELIVERY_HOUR_CANARY,
  canaryHour,
  canaryToday,
} from "@/lib/gifts/rules";

/**
 * POST/GET /api/cron/gift-delivery
 *
 * Hourly. Sends what the paid gift cards still owe:
 *
 *  - the CARD to its recipient, for a paid card whose day has come (its
 *    `deliver_on` is today or past and the Canary clock is at
 *    `DELIVERY_HOUR_CANARY` or later), or that was to go out right after the
 *    payment and the webhook could not send;
 *  - the RECEIPT to the person who bought it, when the webhook could not.
 *
 * NEVER A CARD PAST ITS LAST DAY (`expires_at` before today, Canary): it would
 * arrive unusable. The two card reads ask only for cards still valid today, and
 * a third read finds the paid cards that reached their last day without being
 * sent: each is logged BY ID as needing the team (the list flags it too), and
 * counted as `expired`. Nothing is stamped or sent for them. Since a delivery
 * can be set at most three months after the purchase and a card is valid for
 * twelve, only a card whose every send failed for months gets here.
 *
 * The same pattern as the booking reminders: the row is STAMPED before its
 * email leaves and only the run whose stamp landed sends it, so two runs (or
 * this and the webhook) can never both send one; the stamp is given back only
 * when Resend explicitly refused the message, and a send with no answer keeps
 * it (a duplicate is worse than a late card: the dashboard shows what is
 * claimed and not delivered, and the team re-sends it). With no
 * `RESEND_API_KEY` nothing is stamped.
 *
 * It NEVER looks at whether gifts are on sale: a card paid before the switch
 * went off is still delivered. Guarded by `CRON_SECRET`. The answer is counts
 * and nothing else: no name, address or code.
 */

export const maxDuration = 60;

/** No email starts later than this after the run began. */
const DEADLINE_MS = 45_000;
/** Comfortably under Resend's two requests a second. */
const PAUSE_MS = 600;
/** How many of each kind one run looks at (the next run takes the rest). */
const BATCH = 100;

async function handle(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "CRON_SECRET not set" }, { status: 500 });
  }
  const provided =
    request.headers.get("authorization")?.replace(/^Bearer /, "") ??
    new URL(request.url).searchParams.get("secret");
  if (provided !== secret) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // Nothing to send with: nothing is stamped either. A stamp now would be the
  // end of these deliveries, and with a key they are still owed to the next run.
  if (!process.env.RESEND_API_KEY) {
    console.error("[cron/gift-delivery] RESEND_API_KEY not set: nothing sent");
    return NextResponse.json(
      { error: "RESEND_API_KEY not set" },
      { status: 500 },
    );
  }

  const db = getAdminClient().database;
  const startedAt = Date.now();
  const now = new Date(startedAt);
  const today = canaryToday(now);

  const cards = new Map<string, GiftRow>();
  const receipts = new Map<string, GiftRow>();

  // Cards to go out right after the payment, whatever the hour. Still valid
  // today (an expired one is the team's, below).
  const immediate = await db
    .from("gift_cards")
    .select(GIFT_FIELDS)
    .eq("status", "paid")
    .is("delivered_at", null)
    .is("delivery_claimed_at", null)
    .is("deliver_on", null)
    .gte("expires_at", today)
    .order("paid_at")
    .limit(BATCH);
  // Cards set for a day: only from the delivery hour on, and still valid.
  const scheduled =
    canaryHour(now) >= DELIVERY_HOUR_CANARY
      ? await db
          .from("gift_cards")
          .select(GIFT_FIELDS)
          .eq("status", "paid")
          .is("delivered_at", null)
          .is("delivery_claimed_at", null)
          .lte("deliver_on", today)
          .gte("expires_at", today)
          .order("deliver_on")
          .limit(BATCH)
      : { data: [], error: null };
  // Paid cards that reached their last day without being sent: never sent
  // by a run, said to the team by id (only the id is read).
  const lapsed = await db
    .from("gift_cards")
    .select("id")
    .eq("status", "paid")
    .is("delivered_at", null)
    .is("delivery_claimed_at", null)
    .lt("expires_at", today)
    .order("expires_at")
    .limit(BATCH);
  // Receipts nobody has sent yet.
  const owedReceipts = await db
    .from("gift_cards")
    .select(GIFT_FIELDS)
    .in("status", ["paid", "delivered", "redeemed"])
    .is("receipt_claimed_at", null)
    .order("paid_at")
    .limit(BATCH);

  if (
    immediate.error ||
    scheduled.error ||
    lapsed.error ||
    owedReceipts.error
  ) {
    console.error("[cron/gift-delivery] query failed");
    return NextResponse.json({ error: "Query failed" }, { status: 500 });
  }

  const expired = ((lapsed.data ?? []) as { id: string }[]).map((r) => r.id);
  for (const id of expired) {
    console.error(
      `[cron/gift-delivery] gift ${id} reached its last day without being sent: not sent, it needs the team`,
    );
  }

  for (const row of [
    ...((immediate.data ?? []) as GiftRow[]),
    ...((scheduled.data ?? []) as GiftRow[]),
  ]) {
    if (isCardDue(row, now)) cards.set(row.id, row);
  }
  for (const row of (owedReceipts.data ?? []) as GiftRow[]) {
    receipts.set(row.id, row);
  }

  const counts = {
    cards: { sent: 0, refused: 0, unknown: 0, skipped: 0 },
    receipts: { sent: 0, refused: 0, unknown: 0, skipped: 0 },
    /** Paid cards past their last day, never sent: the team's. */
    expired: expired.length,
  };
  let asked = 0;
  const pause = async () => {
    if (asked > 0) await new Promise((r) => setTimeout(r, PAUSE_MS));
    asked += 1;
  };

  // The cards first: they are what somebody is waiting for.
  for (const row of cards.values()) {
    if (Date.now() - startedAt > DEADLINE_MS) break;
    await pause();
    counts.cards[await sendCard(db, row)] += 1;
  }
  for (const row of receipts.values()) {
    if (Date.now() - startedAt > DEADLINE_MS) break;
    await pause();
    counts.receipts[await sendReceipt(db, row)] += 1;
  }

  const failed =
    counts.cards.refused +
    counts.cards.unknown +
    counts.receipts.refused +
    counts.receipts.unknown;
  return NextResponse.json(
    { ok: failed === 0, ...counts },
    { status: failed === 0 ? 200 : 500 },
  );
}

export async function POST(request: NextRequest) {
  return handle(request);
}

/** Schedulers that can only issue GET are common enough to allow it. */
export async function GET(request: NextRequest) {
  return handle(request);
}
