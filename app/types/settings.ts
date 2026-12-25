export type Tab = "services";

export type TierRow = {
  id: string;
  label: string | null;
  duration_minutes: number | null;
  announced_minutes?: number | null;
  price_eur: number | null;
  price_center_eur: number | null;
  price_suite_eur: number | null;
  color: string | null;
  image_url: string | null;
  /** «Se ve en la web». */
  active: boolean;
  /** «Se puede reservar», from the website. */
  bookable: boolean;
  sort_order: number;
};

export type PlanRow = {
  id: string;
  label: string;
  price_monthly: number | null;
};

export type StaffRow = {
  id: string;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  avatar_url: string | null;
};

export type ModalState = {
  serviceId: string;
  tier?: TierRow;
};

/**
 * What the session-type form sends to be saved: the fields of its modal and
 * nothing else. The server refuses any other key (`saveSessionType`).
 */
export type SessionTypeInput = {
  duration_minutes: number | null;
  /** What clients read instead, when set; never longer. */
  announced_minutes?: number | null;
  /** What the public booking flow charges. */
  price_eur: number | null;
  price_center_eur: number | null;
  price_suite_eur: number | null;
  color: string | null;
  /** «Se ve en la web». Off, it is not booked or given from there either. */
  active: boolean;
  /** «Se puede reservar». Left out, it stays as it is. */
  bookable?: boolean;
  /**
   * «Tarjeta regalo»: whether it can be given (`app_settings.gifts`). Left
   * out when the modal never got to read it: it then stays as it is.
   */
  giftable?: boolean;
  /**
   * Who performs it, in the order the booking form lists them. `null` means
   * "leave the assignments as they are": the modal sends it when it never got
   * to read them, because an empty list would unassign everybody.
   */
  staffIds: string[] | null;
};

/** Why a session type was not saved. Keys of `dashboard.settings.tiers.errors`. */
export type SessionTypeSaveError =
  | "unauthenticated"
  | "forbidden"
  | "invalid"
  | "notFound"
  | "colorTaken"
  /** The advertised length is longer than the reserved one. */
  | "announcedTooLong"
  | "failed"
  /** The session type was saved; its gift switch and its staff were not. */
  | "gift"
  /** The session type itself was saved; its staff assignments were not. */
  | "staff"
  /** No answer in time: it may or may not have been saved. */
  | "timeout";

export type SessionTypeSaveResult =
  { ok: true } | { ok: false; error: SessionTypeSaveError };
