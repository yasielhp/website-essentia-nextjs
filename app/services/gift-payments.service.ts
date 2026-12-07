import { getAdminClient } from "@/lib/insforge-admin";
import { deliverPaidGift } from "@/lib/gifts/delivery";
import { generateGiftCode } from "@/lib/gifts/code";
import { giftExpiry } from "@/lib/gifts/rules";

/**
 * Records a gift card paid on the website, and starts its delivery.
 *
 * Deliberately in `services/` and not `actions/`, for the same reason as
 * `handleBookingPaid` and `handleBonusPaid`: it is only reached from the Redsys
 * webhook after the signature is verified, and as a Server Action it would be
 * a public endpoint that hands out cards.
 *
 * THE PAYMENT IS RECORDED FIRST, in ONE write: a conditional update of the
 * order from `pending` (or `failed`: a refusal notice that was followed by a
 * payment on the same order must not lose the money) to `paid`, which sets the
 * amount the bank said it collected, the payment's time, the card's unique code
 * and its expiry together. Of two notifications racing, or a Redsys retry, only
 * one gets the row; the other changes nothing and sends nothing. There is no
 * step between "paid" and "has its code", so a crash can never leave a card
 * that was paid for and has no code.
 *
 * AN AMOUNT THAT DIFFERS from the stored price is still recorded as paid (the
 * client's money has been taken and the card exists): the row is FLAGGED
 * (`payment_flag`) and the log names its id, so the office checks it. Nothing
 * is refused for it, unlike a bonus: a refused payment would leave a client
 * who paid with nothing.
 *
 * NEVER THROWS: the route answers OK to Redsys whatever happens here, and
 * Redsys does not retry. Anything that fails AFTER the payment is recorded
 * (the receipt, the card) is logged by the row's id and left for the delivery
 * cron. If the payment itself cannot be recorded the log says which order, so
 * it can be settled by hand against the Redsys portal. Nothing of the two
 * people's personal data is logged.
 *
 * Does not look at the on-sale switch: a gift paid before it went off is still
 * recorded and delivered.
 */

type Db = ReturnType<typeof getAdminClient>["database"];

/** The states of a card that already holds its payment: a repeat changes nothing. */
const SETTLED = ["paid", "delivered", "redeemed"];

/** How many fresh codes to try before giving up (a clash is a one-in-a-billion event). */
const CODE_ATTEMPTS = 5;

const isDuplicate = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  (error as { code?: unknown }).code === "23505";

export async function handleGiftPaid(
  redsysOrder: string,
  amountCents: number,
  now: Date = new Date(),
): Promise<void> {
  try {
    const db = getAdminClient().database;

    const { data, error } = await db
      .from("gift_cards")
      .select("id, status, price_cents")
      .eq("redsys_order", redsysOrder)
      .maybeSingle();
    const order = data as {
      id: string;
      status: string;
      price_cents: number;
    } | null;
    if (error) {
      // The webhook found this gift a moment ago, so a read that fails here is
      // money taken and nothing recorded, not an unknown order.
      console.error(
        `[handleGiftPaid] PAYMENT NOT RECORDED: the gift of Redsys order ${redsysOrder} could not be read: settle it by hand`,
      );
      return;
    }
    if (!order) {
      console.error("[handleGiftPaid] no gift for the order", redsysOrder);
      return;
    }
    // A repeat of a notification, or a card already settled: nothing to do.
    if (SETTLED.includes(order.status)) return;
    // Any other state is money that arrived for a card the code does not
    // expect to be paid (a CANCELLED one): nothing is recorded, so it is said
    // by the card's id and the bank's order, for the office to settle by hand.
    if (order.status !== "pending" && order.status !== "failed") {
      console.error(
        `[handleGiftPaid] a payment arrived for gift ${order.id} (Redsys order ${redsysOrder}) in state "${order.status}": NOT recorded, check it by hand`,
      );
      return;
    }

    const readable =
      Number.isInteger(amountCents) && amountCents >= 0 ? amountCents : null;
    const flag =
      readable === null
        ? "amount_unreadable"
        : readable !== order.price_cents
          ? "amount_mismatch"
          : null;

    const claimed = await record(db, order.id, readable, flag, now);
    if (claimed === "error") {
      console.error(
        `[handleGiftPaid] PAYMENT NOT RECORDED for gift ${order.id}, Redsys order ${redsysOrder}: settle it by hand`,
      );
      return;
    }
    if (claimed === "taken") return;

    if (flag) {
      console.error(
        `[handleGiftPaid] amount differs on gift ${order.id} (${flag}): expected ${order.price_cents} cents, the bank said ${amountCents}. Needs review.`,
      );
    }

    await deliverPaidGift(db, order.id, now);
  } catch {
    console.error(
      "[handleGiftPaid] failed for Redsys order",
      redsysOrder,
      "- if the card is not marked paid, settle it by hand",
    );
  }
}

/**
 * The one write: pending (or failed) to paid, with the amount, the time, the
 * code and the expiry. `"taken"` when nobody had the row to claim (somebody
 * else already did), `"error"` when the database refused.
 */
async function record(
  db: Db,
  id: string,
  amountCents: number | null,
  flag: string | null,
  now: Date,
): Promise<"claimed" | "taken" | "error"> {
  for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt++) {
    const { data, error } = await db
      .from("gift_cards")
      .update({
        status: "paid",
        amount_paid_cents: amountCents,
        payment_flag: flag,
        paid_at: now.toISOString(),
        code: generateGiftCode(),
        expires_at: giftExpiry(now),
        updated_at: now.toISOString(),
      })
      .eq("id", id)
      .in("status", ["pending", "failed"])
      .select("id");
    if (!error) {
      return ((data ?? []) as unknown[]).length > 0 ? "claimed" : "taken";
    }
    // Only a clash of codes is worth another code.
    if (!isDuplicate(error)) return "error";
  }
  return "error";
}
