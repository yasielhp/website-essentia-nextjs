import { createRateLimiter } from "@/lib/campaigns/rate-limit";
import { findGiftableTier, readGiftables } from "@/lib/gifts/catalog";
import type { GiftTreatment } from "@/lib/gifts/catalog";
import { generateGiftCode } from "@/lib/gifts/code";
import { deliverPaidGift } from "@/lib/gifts/delivery";
import { giftDeskSchema, type GiftDeskInput } from "@/lib/gifts/desk-schema";
import { FREE_METHOD } from "@/lib/payments/methods";
import { giftDeskOrderId } from "@/lib/gifts/orders";
import { canaryToday, giftExpiry } from "@/lib/gifts/rules";
import { asTeam, type TeamCall, type TeamFailure } from "@/lib/gifts/team-call";

/**
 * A gift card sold at the desk: somebody buys it at the centre and pays there,
 * and a member of the team (admin or staff, `asTeam`) creates it from the
 * dashboard (owner's decision, 2026-12-25). The thin Server Actions are in
 * `app/actions/gifts.ts`.
 *
 * SERVER ONLY. The card is BORN PAID, in one insert, with its code, payment
 * time and expiry: there is no bank and no `pending` order. What it gives and
 * what it costs are read here (`findGiftableTier`), never taken from the input.
 * It does not ask the on-sale switch: that one is about selling on the website.
 *
 * ONE SALE, ONE CARD: the request's id is the card's id. A second press, or a
 * retry after a `timeout`, finds the card already made and answers with it; the
 * senders' claims (`delivery.ts`) keep it to one email each.
 *
 * Nothing here logs a name, an address, a dedication or a code.
 */

const CALL_DEADLINE_MS = 8_000;
/** The whole creation, its emails included. */
const SEND_DEADLINE_MS = 15_000;
/**
 * How long the answer waits for the emails. Shorter than the call's deadline:
 * the card exists by then, and a slow Resend must not turn it into `timeout`.
 */
const DELIVERY_WAIT_MS = 8_000;
/** Fresh code and order numbers to try when one is taken. */
const INSERT_ATTEMPTS = 5;

/** Per member of the team: a brake on a runaway form, in memory. */
const deskBrake = createRateLimiter({ max: 20, windowMs: 10 * 60_000 });

export type GiftDeskTreatmentsReply =
  { ok: true; treatments: GiftTreatment[] } | { ok: false; error: TeamFailure };

export type GiftDeskReply =
  | {
      ok: true;
      id: string;
      code: string;
      /**
       * `sent`: the card went to the recipient. `scheduled`: it goes on its
       * later day. `pending`: not confirmed, the delivery cron or «Reenviar»
       * takes it from here.
       */
      delivery: "sent" | "scheduled" | "pending";
    }
  | {
      ok: false;
      error:
        | TeamFailure
        | "invalid"
        | "not_giftable"
        | "price_changed"
        | "rate_limited";
    };

/** What can be given today. A read that fails is `failed`, never an empty list. */
export async function giftDeskTreatmentsCore(
  accessToken: string | null,
): Promise<GiftDeskTreatmentsReply> {
  const run = await asTeam(
    accessToken,
    CALL_DEADLINE_MS,
    "desk treatments",
    async ({ db }) => {
      const treatments = await readGiftables(db, "es");
      if (treatments === null) throw new Error("read");
      return treatments;
    },
  );
  return run.done
    ? { ok: true, treatments: run.value }
    : { ok: false, error: run.error };
}

type Made = {
  id: string;
  code: string;
  deliver_on: string | null;
  delivered_at: string | null;
  paid_method: string | null;
  created_by: string | null;
};

/** The card with this id, or null when there is none. Throws on a failed read. */
async function readMade(db: TeamCall["db"], id: string): Promise<Made | null> {
  const { data, error } = await db
    .from("gift_cards")
    .select("id, code, deliver_on, delivered_at, paid_method, created_by")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error("read");
  return (data as Made | null) ?? null;
}

/** Waits for `work`, but no longer than `ms`. */
async function atMost(ms: number, work: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    work,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
    }),
  ]);
  clearTimeout(timer);
}

/**
 * The receipt and, when its day has come, the card; then what became of the
 * card. Never fails the call: the card exists whatever Resend does.
 */
async function deliver(call: TeamCall, card: Made): Promise<GiftDeskReply> {
  call.wrote = true;
  let after: Made | null = card;
  try {
    // `deliverPaidGift` never throws.
    await atMost(DELIVERY_WAIT_MS, deliverPaidGift(call.db, card.id));
    after = await readMade(call.db, card.id);
  } catch {
    console.error(`[gifts] desk: the delivery of ${card.id} could not be read`);
  }
  const delivery = after?.delivered_at
    ? "sent"
    : card.deliver_on !== null && card.deliver_on > canaryToday()
      ? "scheduled"
      : "pending";
  return { ok: true, id: card.id, code: card.code, delivery };
}

/**
 * A card that already has this request's id: the same sale asked again. It is
 * answered only when the desk made it and it was this member; anything else
 * holding the id is `failed`.
 */
function again(
  call: TeamCall,
  card: Made,
): Promise<GiftDeskReply> | GiftDeskReply {
  if (card.paid_method === null || card.created_by !== call.team.userId) {
    console.error(`[gifts] desk: the id ${card.id} belongs to another card`);
    return { ok: false, error: "failed" };
  }
  return deliver(call, card);
}

/** The one insert, born paid. A clash of code or order number draws new ones. */
async function insertCard(
  call: TeamCall,
  input: GiftDeskInput,
  treatment: GiftTreatment,
): Promise<GiftDeskReply> {
  const userId = call.team.userId;
  for (let attempt = 0; attempt < INSERT_ATTEMPTS; attempt++) {
    const now = new Date();
    const code = generateGiftCode();
    call.wrote = true;
    const { error } = await call.db
      .from("gift_cards")
      .insert([
        {
          id: input.requestId,
          status: "paid",
          code,
          tier_id: treatment.tierId,
          service_id: treatment.serviceId,
          treatment_name: treatment.name,
          treatment_minutes: treatment.minutes,
          price_cents: treatment.priceCents,
          sender_name: input.senderName,
          sender_email: input.senderEmail.toLowerCase(),
          recipient_name: input.recipientName,
          recipient_email: input.recipientEmail.toLowerCase(),
          message: input.message ? input.message : null,
          deliver_on: input.deliverOn,
          locale: input.locale,
          redsys_order: giftDeskOrderId(now),
          // Given away: nothing was collected; the price stays beside it.
          amount_paid_cents:
            input.paidMethod === FREE_METHOD ? 0 : treatment.priceCents,
          paid_at: now.toISOString(),
          expires_at: giftExpiry(now),
          paid_method: input.paidMethod,
          created_by: userId,
        },
      ])
      .select("id")
      .single();
    if (!error) {
      console.info(
        `[gifts] gift ${input.requestId} was created at the desk by team member ${userId}`,
      );
      return deliver(call, {
        id: input.requestId,
        code,
        deliver_on: input.deliverOn,
        delivered_at: null,
        paid_method: input.paidMethod,
        created_by: userId,
      });
    }
    // Which unique value clashed is asked of the table, not of the error's
    // text: a card with this id is this sale already made (by the other press,
    // or by a write whose answer was lost).
    const made = await readMade(call.db, input.requestId);
    if (made) return again(call, made);
    // Without one, a clash is of the code or the order number.
    if ((error as { code?: unknown }).code !== "23505") break;
  }
  console.error(`[gifts] desk: the card ${input.requestId} was not created`);
  return { ok: false, error: "failed" };
}

export async function createGiftCardCore(
  accessToken: string | null,
  input: unknown,
): Promise<GiftDeskReply> {
  const run = await asTeam(
    accessToken,
    SEND_DEADLINE_MS,
    "desk create",
    async (call): Promise<GiftDeskReply> => {
      const parsed = giftDeskSchema.safeParse(input);
      if (!parsed.success) return { ok: false, error: "invalid" };
      const sale = parsed.data;

      // A retry is answered before the price and the brake: the card it asks
      // for was sold as it was, whatever changed since.
      const made = await readMade(call.db, sale.requestId);
      if (made) return again(call, made);

      if (!deskBrake.take(call.team.userId)) {
        return { ok: false, error: "rate_limited" };
      }
      const treatment = await findGiftableTier(call.db, sale.tierId);
      if (treatment === "failed") return { ok: false, error: "failed" };
      if (!treatment) return { ok: false, error: "not_giftable" };
      if (treatment.priceCents !== sale.expectedPriceCents) {
        return { ok: false, error: "price_changed" };
      }
      return insertCard(call, sale, treatment);
    },
  );
  return run.done ? run.value : { ok: false, error: run.error };
}
