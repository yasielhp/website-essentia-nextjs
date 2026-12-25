import { getAdminClient } from "@/lib/insforge-admin";
import { writeContact } from "@/lib/contacts/write-contact";
import { sendEmail } from "@/emails/send";
import { bonusPurchaseEmail } from "@/emails/templates/bonus-purchase";
import { fixedBlocksByKind } from "@/lib/messages/fixed-blocks";
import { renderMessageEmail } from "@/lib/messages/render";
import { bonusExpiry, bonusToday } from "@/lib/bonuses/expiry";
import { shouldGrantBonus } from "@/lib/bonuses/orders";
import { formatLongDate, formatPrice } from "@/utils/format";

type OrderRow = {
  id: string;
  tier_id: string;
  plan_id: string | null;
  sessions: number;
  price_eur: number | string;
  validity_days: number;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  preferred_language: "en" | "es";
  status: string;
};

const ORDER_FIELDS =
  "id, tier_id, plan_id, sessions, price_eur, validity_days, first_name, last_name, email, phone, preferred_language, status";

/**
 * Turns a paid bonus order into a bonus on the client's file.
 *
 * Deliberately in `services/` and not `actions/`, for the same reason as
 * `handleBookingPaid`: it is only reached from the Redsys webhook after the
 * signature is verified, and as a Server Action it would be a public endpoint
 * that hands out bonuses.
 *
 * Three guards, in this order. The order must be `pending` and the bank must
 * have collected exactly its price (`shouldGrantBonus`). The claim —
 * `pending` → `paid` — is a single conditional UPDATE, so of two notifications
 * racing only one gets the row and only one bonus is made. And if anything
 * after the claim fails the order goes back to `pending` and the error
 * propagates, which makes the webhook answer KO so Redsys tries again; nobody
 * is left having paid for a bonus that was never created.
 */
export async function handleBonusPaid(
  redsysOrder: string,
  amountCents: number,
): Promise<void> {
  const db = getAdminClient().database;

  const { data, error: readError } = await db
    .from("bonus_orders")
    .select(ORDER_FIELDS)
    .eq("redsys_order", redsysOrder)
    .maybeSingle();
  // Not "no such order": the client has paid, so Redsys must try again.
  if (readError) throw new Error("the bonus order could not be read");
  const order = data as OrderRow | null;
  if (!order) {
    console.error("[handleBonusPaid] no order for", redsysOrder);
    return;
  }

  const decision = shouldGrantBonus(
    { status: order.status, priceEur: Number(order.price_eur) },
    amountCents,
  );
  if (!decision.grant) {
    if (decision.reason === "amount_mismatch") {
      // Never hand over a bonus for less than it is worth: park the order for
      // somebody to look at.
      await db
        .from("bonus_orders")
        .update({ status: "failed" })
        .eq("id", order.id)
        .eq("status", "pending");
      console.error(
        `[handleBonusPaid] amount mismatch on order ${order.id}: expected ${order.price_eur} EUR, bank collected ${amountCents} cents. Needs review.`,
      );
    }
    return;
  }

  const paidEur = amountCents / 100;
  const { data: claimed, error: claimError } = await db
    .from("bonus_orders")
    .update({
      status: "paid",
      paid_at: new Date().toISOString(),
      paid_amount_eur: paidEur,
    })
    .eq("id", order.id)
    .eq("status", "pending")
    .select("id");
  // A refused write is not somebody else's claim: nobody has made the bonus.
  if (claimError) throw new Error("the bonus order could not be claimed");
  if (((claimed ?? []) as unknown[]).length === 0) return;

  const release = () =>
    db
      .from("bonus_orders")
      .update({ status: "pending", paid_at: null, paid_amount_eur: null })
      .eq("id", order.id);

  try {
    // The public way, as the booking form writes its contact: the order was
    // typed by somebody who proved no address, so an EXISTING contact keeps
    // its name, phone and language (the order keeps what was typed) and a new
    // one is created with it. No consent: buying a bonus is not consent to a
    // mailing list.
    const contactId = await writeContact(
      db,
      {
        email: order.email,
        firstName: order.first_name,
        lastName: order.last_name,
        phone: order.phone,
        language: order.preferred_language,
        gender: null,
        newsletter: null,
        whatsappMarketing: null,
      },
      "public",
    );
    if (!contactId) {
      throw new Error("the contact could not be written");
    }

    const purchasedAt = bonusToday();
    const { data: bonus, error: bonusError } = await db
      .from("contact_bonuses")
      .insert([
        {
          contact_id: contactId,
          plan_id: order.plan_id,
          tier_id: order.tier_id,
          sessions_total: order.sessions,
          price_eur: Number(order.price_eur),
          paid_method: "online",
          purchased_at: purchasedAt,
          expires_at: bonusExpiry(purchasedAt, order.validity_days),
        },
      ])
      .select("id")
      .single();
    const bonusId = (bonus as { id: string } | null)?.id;
    if (bonusError || !bonusId)
      throw new Error("contact_bonuses insert failed");

    await db
      .from("bonus_orders")
      .update({ contact_id: contactId, contact_bonus_id: bonusId })
      .eq("id", order.id);

    // Someone who has bought is a client; a failure here is not worth undoing
    // a payment for.
    try {
      await db.rpc("promote_contact_to_client", {
        p_contact_id: contactId,
      });
    } catch {
      // fail-open
    }

    await sendConfirmation(
      order,
      bonusExpiry(purchasedAt, order.validity_days),
    );
  } catch (err) {
    await release();
    throw err;
  }
}

/** Never throws: the bonus exists, and an email that fails is only logged. */
async function sendConfirmation(
  order: OrderRow,
  expiresOn: string,
): Promise<void> {
  try {
    const db = getAdminClient().database;
    const { data: tier } = await db
      .from("service_tiers")
      .select("label")
      .eq("id", order.tier_id)
      .maybeSingle();
    const service = (tier as { label: string | null } | null)?.label ?? "";
    const locale = order.preferred_language;

    const amount = formatPrice(Number(order.price_eur), locale);
    const expires = formatLongDate(expiresOn, locale);
    const legacySubject =
      locale === "es"
        ? `Tu bono de ${order.sessions} sesiones está confirmado`
        : `Your ${order.sessions}-session voucher is confirmed`;
    // The admin's version of the message, if they edited it; otherwise (or if
    // reading it fails) `legacy` and the email goes out as it always has.
    const custom = await renderMessageEmail({
      key: "bonus_purchase",
      locale,
      vars: {
        first_name: order.first_name,
        service,
        sessions: String(order.sessions),
        amount_paid: amount,
        expires_on: expires,
      },
      blocks: () =>
        fixedBlocksByKind("bonus_purchase", {
          locale,
          service,
          date: "",
          time: "",
          bonus: { sessions: order.sessions, amount, expiresOn: expires },
        }),
    });

    if (custom.kind === "skip") {
      // Switched off in the list of Messages. A voucher has no booking, so
      // there is no history to write to: it is said in the log.
      console.warn(
        `[handleBonusPaid] bonus_purchase is switched off: the confirmation for order ${order.id} was not sent`,
      );
      return;
    }
    const { error } = await sendEmail({
      to: order.email,
      subject: custom.kind === "custom" ? custom.subject : legacySubject,
      html:
        custom.kind === "custom"
          ? custom.html
          : bonusPurchaseEmail({
              name: order.first_name,
              service,
              sessions: order.sessions,
              amount,
              expiresOn: expires,
              locale,
            }),
    });
    if (error) console.error("[handleBonusPaid] email failed:", error);
  } catch (err) {
    console.error("[handleBonusPaid] email failed:", err);
  }
}
