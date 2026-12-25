/** Booking domain types shared by the dashboard, the public flow and actions. */

export type BookingStatus =
  "draft" | "pending" | "confirmed" | "cancelled" | "completed" | "paid";

export type PaymentStatus =
  "pending" | "deposit_paid" | "paid" | "failed" | "refunded";

/** How the client chose to pay; `bonus`, `none` and `free` are set by the team. */
export type BookingPaymentMode =
  "deposit" | "full" | "bonus" | "gift" | "none" | "free";

/** How money taken at the counter was handed over. */
export type BalanceMethod = "cash" | "card" | "transfer" | "other";

/** Payload accepted by the dashboard's full booking edit form. */
export type UpdateBookingPayload = {
  service_id: string;
  /** Who performs it, or null when the centre has not allocated anybody yet. */
  staff_id?: string | null;
  service_title: string;
  tier_id: string | null;
  /** Omitted to keep the stored price, which may carry a web discount. */
  price_eur?: number | null;
  duration: string | null;
  date: string | null;
  time: string | null;
  location: string | null;
  location_address: string | null;
  notes: string | null;
  first_name: string;
  last_name: string;
  email: string;
  phone: string | null;
  status: string;
  /** Payment keys are sent only when the person changed them. */
  payment_status?: PaymentStatus;
  payment_mode?: BookingPaymentMode | null;
  amount_paid_eur?: number;
  balance_settled_at?: string | null;
  balance_settled_method?: BalanceMethod | null;
};

/** What the public cancellation page needs, and nothing that identifies anyone else. */
export type CancellableBooking = {
  /** Printed through `serviceNameIn`, in the page's language: the title is stored in English. */
  serviceId: string | null;
  serviceTitle: string | null;
  sessionType: string | null;
  date: string | null;
  time: string | null;
  duration: string | null;
  status: string | null;
  firstName: string | null;
  /** False once the session is inside the free-cancellation window. */
  cancellable: boolean;
  alreadyCancelled: boolean;
  /**
   * What cancelling now returns to the client (money paid online), or null
   * when nothing would: not paid online, or no longer cancellable.
   */
  refundEur: number | null;
  /** The session is drawn from a bonus (it goes back to it, or is lost). */
  bonusSession: boolean;
  /** It was paid for with a gift card. */
  giftSession: boolean;
};

/** A booking row as read from the database. */
export type Booking = {
  id: string;
  service_id: string | null;
  service_title: string | null;
  tier_id: string | null;
  price_eur: number | null;
  duration: string | null;
  date: string | null;
  time: string | null;
  location: string | null;
  location_address: string | null;
  notes: string | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  status: string | null;
  payment_status: string | null;
  payment_mode: BookingPaymentMode | null;
  amount_paid_eur: number | null;
  balance_settled_at: string | null;
  balance_settled_method: BalanceMethod | null;
  google_event_id: string | null;
  contact_id: string | null;
  user_id: string | null;
  created_at: string | null;
};

/** What the calendar's side sheet shows of one booking. */
export type BookingPeek = {
  id: string;
  service_id: string | null;
  service_title: string | null;
  date: string | null;
  time: string | null;
  duration: string | null;
  status: string | null;
  payment_status: string | null;
  payment_mode: BookingPaymentMode | null;
  price_eur: number | null;
  amount_paid_eur: number | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  contact_id: string | null;
  staff_id: string | null;
  /** Resolved on the server from `staff_id`; null when nobody is assigned. */
  staff_name: string | null;
  location: string | null;
  location_address: string | null;
  notes: string | null;
  service_tiers: { label: string | null; color: string | null } | null;
};
