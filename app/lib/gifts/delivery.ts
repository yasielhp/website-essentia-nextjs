import { getAdminClient } from "@/lib/insforge-admin";
import { sendEmailBatch } from "@/emails/send";
import { giftCardEmail, giftCardSubject } from "@/emails/templates/gift-card";
import {
  giftReceiptEmail,
  giftReceiptSubject,
} from "@/emails/templates/gift-receipt";
import { formatLongDate } from "@/lib/format-date";
import { formatPrice } from "@/utils/format";
import { giftEmailPhoto } from "./email-photo";
import { giftRedeemUrl } from "./redeem-link";
import { getCampaignUrl } from "@/lib/env";
import { DELIVERY_HOUR_CANARY, canaryHour, canaryToday } from "./rules";

/**
 * Sending what a paid gift card owes: the receipt to the person who bought it
 * and the card to the person who receives it.
 *
 * SERVER ONLY. Shared by the Redsys webhook (right after the payment is
 * recorded), the delivery cron (what is due, and what the webhook could not
 * send) and the dashboard's re-send. Nothing here looks at the on-sale switch:
 * a gift paid before the switch went off is still delivered.
 *
 * THE STAMP GOES FIRST, as in the booking reminders. `receipt_claimed_at` and
 * `delivery_claimed_at` are written BEFORE the email leaves, by one
 * conditional update that only a row nobody has stamped yet takes, and only the
 * caller whose stamp landed sends: so the webhook and the cron, or two runs of
 * the cron, can never both send the same card. A duplicate is worse than a
 * late one. The stamp is given back ONLY when Resend explicitly refused the
 * message (a 4xx: nothing left, the next run tries again); a request that got
 * no answer, a 5xx or an exception may have gone out, so the stamp stays, the
 * error is logged by the row's id, and the dashboard shows the card as claimed
 * and not delivered, where a person re-sends it.
 *
 * With no `RESEND_API_KEY` nothing is stamped (the email helper shrugs without
 * a key, and a stamp would end the delivery).
 *
 * NOTHING THROWS, and nothing here logs a name, an address or a dedication:
 * the recipient's come from another person. The id of the row is what a log
 * line carries.
 */

type Db = ReturnType<typeof getAdminClient>["database"];
type Email = Parameters<typeof sendEmailBatch>[0][number];

export type GiftRow = {
  id: string;
  code: string | null;
  status: string;
  service_id: string;
  treatment_name: string;
  treatment_minutes: number;
  price_cents: number;
  sender_name: string;
  sender_email: string;
  recipient_name: string;
  recipient_email: string;
  message: string | null;
  deliver_on: string | null;
  locale: "es" | "en";
  amount_paid_cents: number | null;
  expires_at: string | null;
  receipt_claimed_at: string | null;
  delivery_claimed_at: string | null;
  delivered_at: string | null;
};

export const GIFT_FIELDS =
  "id, code, status, service_id, treatment_name, treatment_minutes, price_cents, sender_name, sender_email, recipient_name, recipient_email, message, deliver_on, locale, amount_paid_cents, expires_at, receipt_claimed_at, delivery_claimed_at, delivered_at";

/**
 * Whether a card's last day has passed (`expires_at` is that day, Canary,
 * inclusive: it still works on it). A card with no last day is not "expired"
 * here: a paid card always has one (the table's CHECK), and the senders refuse
 * a card without it on their own.
 */
export function isCardExpired(
  row: Pick<GiftRow, "expires_at">,
  now: Date = new Date(),
): boolean {
  return row.expires_at !== null && row.expires_at < canaryToday(now);
}

/**
 * The card of a paid gift, never sent and not yet claimed: due when its day
 * and hour have come. NEVER a card past its last day: an expired card sent by
 * itself would arrive unusable. The cron leaves such a card for the team (it
 * says so in its log, by id), and the list flags it.
 */
export function isCardDue(
  row: Pick<
    GiftRow,
    | "status"
    | "deliver_on"
    | "delivered_at"
    | "delivery_claimed_at"
    | "expires_at"
  >,
  now: Date = new Date(),
): boolean {
  if (row.status !== "paid") return false;
  if (row.delivered_at || row.delivery_claimed_at) return false;
  if (isCardExpired(row, now)) return false;
  // Right after the payment: no hour to wait for, whatever the clock says.
  if (row.deliver_on === null) return true;
  return (
    row.deliver_on <= canaryToday(now) &&
    canaryHour(now) >= DELIVERY_HOUR_CANARY
  );
}

/** What became of one send. */
export type SendOutcome = "sent" | "refused" | "unknown" | "skipped";

/** The states a card may be stamped in: what each send is owed by. */
const STAMPABLE = {
  // Only a card still waiting to be sent: one the team cancelled (or that was
  // redeemed, or sent by somebody else) between the read and the stamp is not
  // taken, so it is never e-mailed.
  delivery_claimed_at: ["paid"],
  // A receipt is owed for a card that was paid, whatever became of it since,
  // except a cancelled one.
  receipt_claimed_at: ["paid", "delivered", "redeemed"],
} as const;

/**
 * Takes the claim of one send: ONE conditional update that lands only on a
 * row nobody has stamped yet AND that is still in a state that is owed this
 * send, so the state read a moment ago is checked again by the write itself.
 */
async function stamp(
  db: Db,
  id: string,
  column: "receipt_claimed_at" | "delivery_claimed_at",
): Promise<boolean> {
  const { data, error } = await db
    .from("gift_cards")
    .update({ [column]: new Date().toISOString() })
    .eq("id", id)
    .is(column, null)
    .in("status", [...STAMPABLE[column]])
    .select("id");
  if (error) {
    console.error(`[gifts] could not stamp ${column} on ${id}`);
    return false;
  }
  return ((data ?? []) as unknown[]).length > 0;
}

async function giveBack(
  db: Db,
  id: string,
  column: "receipt_claimed_at" | "delivery_claimed_at",
): Promise<void> {
  const { error } = await db
    .from("gift_cards")
    .update({ [column]: null })
    .eq("id", id);
  if (error) {
    console.error(`[gifts] could not give back ${column} on ${id}`);
  }
}

/**
 * Sends one email and says what became of it. Never throws.
 *
 * Through `sendEmailBatch` (a lot of one), NOT `sendEmail`: the single sender
 * prints the recipient's ADDRESS in its log when Resend refuses, and here the
 * address is a stranger's, given by somebody else. The batch sender logs only
 * what Resend said, and tells apart the two things this code must tell apart:
 * `rejected` is Resend itself turning the message down with a 4xx (nothing
 * left: the stamp goes back), and an error that is not that (no answer, a 5xx,
 * an exception) may have gone out all the same (the stamp stays). No id and no
 * error is nothing sent either (no address, no key): refused, as in the
 * reminder cron's one-by-one path.
 */
async function send(
  email: Email,
  id: string,
  what: "receipt" | "card",
): Promise<"sent" | "refused" | "unknown"> {
  let result: Awaited<ReturnType<typeof sendEmailBatch>>;
  try {
    result = await sendEmailBatch([email]);
  } catch {
    console.error(`[gifts] the ${what} of ${id} may not have been sent`);
    return "unknown";
  }
  if (result.ids[0]) return "sent";
  if (result.error && !result.rejected) return "unknown";
  return "refused";
}

/** The receipt to the sender: once, stamped first. */
export async function sendReceipt(db: Db, row: GiftRow): Promise<SendOutcome> {
  try {
    if (!process.env.RESEND_API_KEY) return "skipped";
    if (row.receipt_claimed_at) return "skipped";
    if (
      !row.expires_at ||
      !["paid", "delivered", "redeemed"].includes(row.status)
    ) {
      return "skipped";
    }
    if (!(await stamp(db, row.id, "receipt_claimed_at"))) return "skipped";

    const locale = row.locale;
    const outcome = await send(
      {
        to: row.sender_email,
        subject: giftReceiptSubject(locale),
        html: giftReceiptEmail({
          senderName: row.sender_name,
          recipientName: row.recipient_name,
          treatment: row.treatment_name,
          // Only a card the centre gave away collected exactly nothing.
          free: row.amount_paid_cents === 0,
          amount: formatPrice(
            (row.amount_paid_cents ?? row.price_cents) / 100,
            locale,
          ),
          deliverOn: row.deliver_on
            ? formatLongDate(row.deliver_on, locale)
            : null,
          expiresOn: formatLongDate(row.expires_at, locale),
          locale,
        }),
      },
      row.id,
      "receipt",
    );
    if (outcome === "refused") {
      await giveBack(db, row.id, "receipt_claimed_at");
      console.error(
        `[gifts] Resend refused the receipt of ${row.id}: stamp given back`,
      );
    } else if (outcome === "unknown") {
      console.error(
        `[gifts] the receipt of ${row.id} is stamped but not confirmed sent`,
      );
    }
    return outcome;
  } catch {
    console.error(`[gifts] the receipt of ${row.id} failed`);
    return "unknown";
  }
}

/** The card email itself: no stamp, no state. */
function cardEmail(row: GiftRow): Email {
  const locale = row.locale;
  return {
    to: row.recipient_email,
    subject: giftCardSubject(row.sender_name, locale),
    html: giftCardEmail({
      recipientName: row.recipient_name,
      senderName: row.sender_name,
      treatment: row.treatment_name,
      minutes: row.treatment_minutes,
      message: row.message,
      code: row.code ?? "",
      expiresOn: formatLongDate(row.expires_at, locale),
      photo: giftEmailPhoto(row.treatment_name),
      redeemUrl: giftRedeemUrl({
        siteUrl: getCampaignUrl(),
        locale,
        serviceId: row.service_id,
        treatment: row.treatment_name,
        code: row.code ?? "",
      }),
      locale,
    }),
    // The card is for its recipient alone: the code is worth a session, and a
    // copy in the office inbox would hand it to whoever reads that.
    blindCopy: false,
  };
}

/** Marks a card delivered, only if it is still `paid` (a redeemed one stays so). */
async function markDelivered(db: Db, id: string): Promise<void> {
  const { error } = await db
    .from("gift_cards")
    .update({
      status: "delivered",
      delivered_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("status", "paid");
  if (error) {
    console.error(`[gifts] the card of ${id} went out but is not marked`);
  }
}

/** The card to the recipient: once, stamped first, delivered on success. */
export async function sendCard(db: Db, row: GiftRow): Promise<SendOutcome> {
  try {
    if (!process.env.RESEND_API_KEY) return "skipped";
    if (!row.code || !row.expires_at) return "skipped";
    if (row.status !== "paid" || row.delivered_at || row.delivery_claimed_at) {
      return "skipped";
    }
    // Past its last day it would arrive unusable: the team decides.
    if (isCardExpired(row)) return "skipped";
    if (!(await stamp(db, row.id, "delivery_claimed_at"))) return "skipped";

    const outcome = await send(cardEmail(row), row.id, "card");
    if (outcome === "sent") {
      await markDelivered(db, row.id);
    } else if (outcome === "refused") {
      await giveBack(db, row.id, "delivery_claimed_at");
      console.error(
        `[gifts] Resend refused the card of ${row.id}: stamp given back`,
      );
    } else {
      console.error(
        `[gifts] the card of ${row.id} is stamped but not confirmed sent`,
      );
    }
    return outcome;
  } catch {
    console.error(`[gifts] the card of ${row.id} failed`);
    return "unknown";
  }
}

/**
 * How long a claim of a card is taken to be a send still on its way (the
 * cron's or the webhook's, or another press of «Reenviar»): a run sends within
 * a minute of stamping. An older claim with no delivery is a send whose fate
 * is unknown, which is exactly what «Reenviar» is for.
 */
export const CLAIM_IN_FLIGHT_MS = 2 * 60_000;

/** Whether the team may send a card now (`resendCard` decides the same). */
export function isResendable(
  row: Pick<GiftRow, "status" | "deliver_on" | "expires_at">,
  now: Date = new Date(),
): boolean {
  if (isCardExpired(row, now)) return false;
  if (row.status === "delivered") return true;
  return (
    row.status === "paid" &&
    (row.deliver_on === null || row.deliver_on <= canaryToday(now))
  );
}

export type ResendOutcome =
  | "sent"
  | "failed"
  | "not_sendable"
  /** Past its last day: it would arrive unusable. */
  | "expired"
  /** Paid and set for a later day: it goes by itself on that day. */
  | "scheduled"
  /** Somebody else is sending it right now, or it changed under the press. */
  | "in_progress";

/**
 * The team's «Reenviar»: the same email, to the address on the card.
 *
 * ONLY A CARD THAT IS DUE: one already delivered, or paid and whose day has
 * come (right after the payment, or its `deliver_on` is today or past). A card
 * set for a later day is NOT sent early (`scheduled`): it goes by itself on its
 * day. Never a card past its last day (`expired`).
 *
 * IT TAKES THE SAME CLAIM AS THE CRON, so a press while the cron or the webhook
 * sends the same card cannot make two emails: `delivery_claimed_at` is moved
 * from the value read to a new one by ONE conditional update (null, or the
 * exact claim read, and the card still `paid` or `delivered`), and only the
 * caller whose update landed sends. A claim younger than `CLAIM_IN_FLIGHT_MS`
 * is a send on its way (`in_progress`, nothing written); an older one on a card
 * never delivered is a send whose fate is unknown, and taking it over is the
 * point of the button. As in the cron, the claim is given back (to what it
 * was) only when Resend explicitly refused; a send with no answer keeps it.
 * Marks the card delivered when it was only paid.
 */
export async function resendCard(
  db: Db,
  row: GiftRow,
  now: Date = new Date(),
): Promise<ResendOutcome> {
  if (!process.env.RESEND_API_KEY) return "failed";
  if (!row.code || !row.expires_at) return "not_sendable";
  if (row.status !== "paid" && row.status !== "delivered") {
    return "not_sendable";
  }
  if (isCardExpired(row, now)) return "expired";
  if (!isResendable(row, now)) return "scheduled";

  const held = row.delivery_claimed_at;
  if (held !== null) {
    const age = now.getTime() - new Date(held).getTime();
    if (!Number.isFinite(age) || age < CLAIM_IN_FLIGHT_MS) return "in_progress";
  }

  const mine = now.toISOString();
  const claim = db
    .from("gift_cards")
    .update({ delivery_claimed_at: mine })
    .eq("id", row.id)
    .in("status", ["paid", "delivered"]);
  const { data, error } = await (
    held === null
      ? claim.is("delivery_claimed_at", null)
      : claim.eq("delivery_claimed_at", held)
  ).select("id");
  if (error) {
    console.error(`[gifts] could not claim the re-send of ${row.id}`);
    return "failed";
  }
  if (((data ?? []) as unknown[]).length === 0) return "in_progress";

  const outcome = await send(cardEmail(row), row.id, "card");
  if (outcome === "sent") {
    if (row.status === "paid") await markDelivered(db, row.id);
    return "sent";
  }
  if (outcome === "refused") {
    // Nothing left: the card is as it was before the press.
    const { error: backError } = await db
      .from("gift_cards")
      .update({ delivery_claimed_at: held })
      .eq("id", row.id)
      .eq("delivery_claimed_at", mine);
    if (backError) {
      console.error(`[gifts] could not give back the re-send of ${row.id}`);
    }
  } else {
    console.error(
      `[gifts] the re-send of ${row.id} is claimed but not confirmed sent`,
    );
  }
  return "failed";
}

/** One gift by id, with everything a send needs, or null. */
export async function readGift(db: Db, id: string): Promise<GiftRow | null> {
  const { data, error } = await db
    .from("gift_cards")
    .select(GIFT_FIELDS)
    .eq("id", id)
    .maybeSingle();
  if (error) return null;
  return (data as GiftRow | null) ?? null;
}

/**
 * What a gift just paid owes right now: its receipt, and its card when the
 * card is due. Called by the webhook after the payment is recorded. Never
 * throws; what fails is left for the cron.
 */
export async function deliverPaidGift(
  db: Db,
  id: string,
  now: Date = new Date(),
): Promise<void> {
  try {
    const row = await readGift(db, id);
    if (!row) return;
    await sendReceipt(db, row);
    if (isCardDue(row, now)) await sendCard(db, row);
  } catch {
    console.error(`[gifts] delivery of ${id} failed: left for the cron`);
  }
}
