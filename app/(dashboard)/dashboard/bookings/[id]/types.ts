import type { BalanceMethod, BookingPaymentMode } from "@/types/booking";

/** One booking as this screen reads it, and whoever made it. */
export type BookingDetail = {
  id: string;
  service_id: string | null;
  /** Stored in English: printed through `serviceNameIn`, in the dashboard's language. */
  service_title: string | null;
  duration: string | null;
  price_eur: number | null;
  tier_id: string | null;
  staff_id: string | null;
  payment_status: string | null;
  payment_mode: BookingPaymentMode | null;
  amount_paid_eur: number | null;
  balance_settled_at: string | null;
  balance_settled_method: BalanceMethod | null;
  service_tiers: {
    label: string | null;
    image_url: string | null;
    color: string | null;
  } | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  date: string | null;
  time: string | null;
  status: string | null;
  location: string | null;
  location_address: string | null;
  notes: string | null;
  created_at: string | null;
  created_by_role: string | null;
  created_by_user_id: string | null;
  contact_id: string | null;
  bonus_id: string | null;
};

/**
 * The client's own record, which the booking only points at.
 *
 * A booking copies the name, email and phone as they were typed that day;
 * everything else about the person — the language they are written to in, how
 * long they have been coming — lives in `contacts` and is read from there.
 */
export type ClientContact = {
  id: string;
  created_at: string | null;
  preferred_language: string | null;
  gender: string | null;
  newsletter_subscribed: boolean | null;
};

export type CreatorProfile = {
  full_name: string | null;
  email: string | null;
  role: string | null;
};

/** The professional performing a booking, as the detail screen shows them. */
export type StaffPerson = {
  name: string;
  jobTitle: string | null;
  avatarUrl: string | null;
};
