/** A payment, whatever it was for. */
export type TxType = "booking" | "membership" | "race" | "education" | "bonus";

export type UnifiedRow = {
  id: string;
  type: TxType;
  title: string;
  subtitle: string | null;
  client: string;
  clientEmail: string | null;
  /** The client's record, when the payment is linked to one. */
  contactId?: string | null;
  reservedBy: string | null;
  date: string | null;
  /** Money received; for older bookings, the price they were booked at. */
  amount: number | null;
  /** The agreed price when it differs from what was received (a deposit). */
  listAmount?: number | null;
  /** A bonus sale: its session count, from which the title is derived. */
  bonusSessions?: number;
  /** Still to collect at the centre; 0 for everything but live bookings. */
  owed?: number;
  status: string | null;
  created_at: string | null;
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
