import { bookingMoney } from "@/lib/payments/ledger";
import { holdsMoney } from "@/lib/payments/checkout-order";
import { FREE_METHOD, COUNTER_METHODS } from "@/lib/payments/methods";
import { giftValueCents, type GiftChange } from "@/lib/gifts/change-rules";

/**
 * The ledger's lines: one for each operation, derived from the table that
 * records it (there is no `transactions` table). Pure, and the ONLY place a
 * row becomes a line, so the transactions screen and the MCP's
 * `list_transactions` agree to the cent.
 *
 * MONEY IS COUNTED ONCE: the sale of a bonus or a gift card is the income; a
 * booking that uses one collects 0 € and says how it was paid.
 */

export type TxType =
  | "booking"
  | "membership"
  | "race"
  | "education"
  | "bonus"
  /** A gift card sold. */
  | "gift"
  /** What was paid to move a gift card to a dearer treatment. */
  | "giftExtra"
  /** A gift card redeemed with no booking (there is none to carry the use). */
  | "giftUse";

/** How a line was paid. */
export type PaidWith =
  | "online"
  | (typeof COUNTER_METHODS)[number]
  | typeof FREE_METHOD
  | "bonus"
  | "gift";

export type UnifiedRow = {
  id: string;
  type: TxType;
  title: string;
  subtitle: string | null;
  /** A booking's service, to name it in the reader's language. */
  serviceId?: string | null;
  client: string;
  clientEmail: string | null;
  /** The client's record, when the payment is linked to one. */
  contactId?: string | null;
  reservedBy: string | null;
  date: string | null;
  /** Money received; for older bookings, the price they were booked at. */
  amount: number | null;
  /** The agreed price when it differs from what was received. */
  listAmount?: number | null;
  /** A bonus sale: its session count, from which the title is derived. */
  bonusSessions?: number;
  tierLabel?: string | null;
  /** Still to collect at the centre; 0 for everything but live bookings. */
  owed?: number;
  status: string | null;
  created_at: string | null;
  paidWith?: PaidWith | null;
  /** The coupon a booking was priced with: what it cost and what came off. */
  coupon?: { code: string; listEur: number; discountEur: number } | null;
  /**
   * A booking's own three fields that say whether it still waits for the
   * bank (`isAwaitingBankPayment`): the sheet uses them to tell a payment
   * still in progress from one left at the bank's page.
   */
  paymentWait?: {
    status: string | null;
    payment_status: string | null;
    payment_mode: string | null;
  };
};

const fullName = (first?: string | null, last?: string | null): string =>
  [first, last].filter(Boolean).join(" ") || "—";

type Person = { first_name: string | null; last_name: string | null } | null;

export type BookingSource = {
  id: string;
  contact_id: string | null;
  service_id: string | null;
  service_title: string | null;
  duration: string | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  created_by_role: string | null;
  date: string | null;
  status: string | null;
  payment_status: string | null;
  payment_mode: string | null;
  price_eur: number | string | null;
  amount_paid_eur: number | string | null;
  created_at: string | null;
  balance_settled_method?: string | null;
  stripe_session_id?: string | null;
  coupon_id?: string | null;
};

export type CouponUseSource = {
  booking_id: string;
  code: string;
  list_cents: number;
  discount_cents: number;
  final_cents: number;
};

/**
 * A form left before paying is not a transaction. A draft that holds money is
 * (a payment that arrived after its hour was taken).
 */
export function isLedgerBooking(r: BookingSource): boolean {
  return r.status !== "draft" || holdsMoney(r);
}

function bookingPaidWith(r: BookingSource, amount: number | null) {
  if (
    r.payment_mode === "bonus" ||
    r.payment_mode === "gift" ||
    r.payment_mode === FREE_METHOD
  ) {
    return r.payment_mode;
  }
  const counter = COUNTER_METHODS.find((m) => m === r.balance_settled_method);
  if (counter) return counter;
  return r.stripe_session_id && (amount ?? 0) > 0 ? "online" : null;
}

export function bookingRow(
  r: BookingSource,
  use?: CouponUseSource | null,
): UnifiedRow {
  const money = bookingMoney(r);
  // Cancelled with nothing collected: it says so, not "pending" or "completed".
  const dropped =
    r.status === "cancelled" &&
    !holdsMoney({ payment_status: null, amount_paid_eur: r.amount_paid_eur }) &&
    money.status !== "failed" &&
    money.status !== "refunded" &&
    !(r.payment_mode === null && money.status === "completed");
  // Only a coupon the booking still carries, at the price it was taken for.
  const coupon =
    r.coupon_id &&
    use &&
    Math.round(Number(r.price_eur) * 100) === use.final_cents
      ? {
          code: use.code,
          listEur: use.list_cents / 100,
          discountEur: use.discount_cents / 100,
        }
      : null;
  return {
    id: r.id,
    type: "booking",
    title: r.service_title || "—",
    serviceId: r.service_id,
    subtitle: r.duration ?? null,
    client: fullName(r.first_name, r.last_name),
    clientEmail: r.email ?? null,
    contactId: r.contact_id,
    reservedBy: r.created_by_role ?? null,
    date: r.date,
    ...money,
    owed: r.status === "cancelled" ? 0 : (money.owed ?? 0),
    status: dropped ? "cancelled" : money.status,
    created_at: r.created_at,
    paidWith: bookingPaidWith(r, money.amount),
    coupon,
    paymentWait: {
      status: r.status,
      payment_status: r.payment_status,
      payment_mode: r.payment_mode,
    },
  };
}

export type BonusSource = {
  id: string;
  contact_id: string | null;
  sessions_total: number;
  price_eur: number | string;
  purchased_at: string;
  created_at: string;
  paid_method: string | null;
  voided_at?: string | null;
  service_tiers?: { label: string | null } | null;
  contacts?: (NonNullable<Person> & { email?: string | null }) | null;
};

/** `soldBy`: `anonymous` for one bought on the website, else the seller's role. */
export function bonusRow(r: BonusSource, soldBy: string): UnifiedRow {
  const price = Number(r.price_eur);
  const free = r.paid_method === FREE_METHOD;
  return {
    id: r.id,
    type: "bonus",
    // Titled from the session count where it is drawn, in the reader's
    // language: a bonus has no name of its own.
    title: "",
    bonusSessions: r.sessions_total,
    tierLabel: r.service_tiers?.label ?? null,
    subtitle: null,
    client: fullName(r.contacts?.first_name, r.contacts?.last_name),
    clientEmail: r.contacts?.email ?? null,
    contactId: r.contact_id,
    reservedBy: soldBy,
    date: r.purchased_at,
    amount: free ? 0 : price,
    listAmount: free ? price : null,
    owed: 0,
    // Like a cancelled gift card: listed, and not counted as income.
    status: r.voided_at ? "cancelled" : "completed",
    created_at: r.created_at,
    paidWith: (r.paid_method as PaidWith | null) ?? null,
  };
}

export type GiftSource = {
  id: string;
  status: string;
  treatment_name: string;
  price_cents: number;
  amount_paid_cents: number | null;
  paid_method?: string | null;
  sender_name: string;
  sender_email: string;
  recipient_name: string;
  recipient_email: string;
  paid_at: string | null;
  redeemed_at: string | null;
  redeemed_booking_id: string | null;
};

/**
 * A card's lines: its sale, each difference paid at the centre to change its
 * treatment (on its own day, by its own means), and its redemption when no
 * booking carries it. An order never paid is not a card sold, so it has none.
 * `changes` are the card's own, oldest first.
 */
export function giftRows(
  r: GiftSource,
  changes: readonly GiftChange[] = [],
): UnifiedRow[] {
  if (!r.paid_at || r.status === "pending" || r.status === "failed") return [];
  const price = r.price_cents / 100;
  const free = r.paid_method === FREE_METHOD;
  const collected = free ? 0 : (r.amount_paid_cents ?? r.price_cents) / 100;
  const sale: UnifiedRow = {
    id: r.id,
    type: "gift",
    // What was sold, whatever it was changed for since.
    title: changes[0]?.from_name ?? r.treatment_name,
    subtitle: null,
    client: r.sender_name,
    clientEmail: r.sender_email,
    reservedBy: r.paid_method ? null : "anonymous",
    date: null,
    amount: collected,
    listAmount: collected === price ? null : price,
    owed: 0,
    status: r.status === "cancelled" ? "cancelled" : "completed",
    created_at: r.paid_at,
    paidWith: (r.paid_method as PaidWith | null | undefined) ?? "online",
  };
  const sold = [
    sale,
    ...changes
      .filter((change) => change.extra_cents > 0)
      .map((change): UnifiedRow => {
        const extra = change.extra_cents / 100;
        const letGo = change.paid_method === FREE_METHOD;
        return {
          ...sale,
          id: change.id,
          type: "giftExtra",
          title: change.to_name,
          client: r.recipient_name,
          clientEmail: r.recipient_email,
          reservedBy: null,
          amount: letGo ? 0 : extra,
          listAmount: letGo ? extra : null,
          created_at: change.created_at,
          paidWith: change.paid_method,
        };
      }),
  ];
  if (r.status !== "redeemed" || r.redeemed_booking_id) return sold;
  return [
    ...sold,
    {
      id: r.id,
      type: "giftUse",
      title: r.treatment_name,
      subtitle: null,
      client: r.recipient_name,
      clientEmail: r.recipient_email,
      reservedBy: null,
      date: r.redeemed_at,
      amount: 0,
      listAmount: giftValueCents(r.price_cents, changes) / 100,
      owed: 0,
      status: "completed",
      created_at: r.redeemed_at,
      paidWith: "gift",
    },
  ];
}

export type MembershipSource = {
  id: string;
  plan: string | null;
  status: string | null;
  start_date: string | null;
  created_at: string | null;
  first_name?: string | null;
  last_name?: string | null;
};

/** A membership records no money: it is listed with no amount. */
export function membershipRow(r: MembershipSource): UnifiedRow {
  return {
    id: r.id,
    type: "membership",
    title: r.plan ?? "Membership",
    subtitle: null,
    client: fullName(r.first_name, r.last_name),
    clientEmail: null,
    contactId: null,
    reservedBy: null,
    date: r.start_date,
    amount: null,
    status: r.status,
    created_at: r.created_at,
  };
}

/** A place in a race or a course: no money is recorded for either. */
export function registrationRow(
  type: "race" | "education",
  r: {
    id: string;
    contact_id: string | null;
    created_at: string | null;
    title: string | null;
    contacts?: Person;
  },
): UnifiedRow {
  return {
    id: r.id,
    type,
    title: r.title ?? "—",
    subtitle: null,
    client: fullName(r.contacts?.first_name, r.contacts?.last_name),
    clientEmail: null,
    contactId: r.contact_id,
    reservedBy: null,
    date: r.created_at,
    amount: null,
    status: "confirmed",
    created_at: r.created_at,
  };
}

/** Newest first; a line with no date goes last. */
export function newestFirst(rows: UnifiedRow[]): UnifiedRow[] {
  return rows.sort((a, b) =>
    (b.created_at ?? "").localeCompare(a.created_at ?? ""),
  );
}
