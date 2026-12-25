/** A membership row, as the page and its table read it. */
export type Subscription = {
  id: string;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  plan: string;
  status: string;
  start_date: string | null;
  end_date: string | null;
  created_at: string;
};

/** One membership as its own page shows it, with the plans it can move to. */
export type SubscriptionDetail = Subscription & {
  /** The contact with the same address, if there is one. */
  contact_id: string | null;
  notes: string | null;
};

export type PlanOption = { id: string; label: string };

/** What the page saves: the membership's own fields, not the person's. */
export type SubscriptionPayload = {
  plan: string;
  status: string;
  /** YYYY-MM-DD or "". */
  startDate: string;
  endDate: string;
  notes: string;
};
