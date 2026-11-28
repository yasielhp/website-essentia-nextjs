import { describe, expect, it } from "bun:test";
import { heldEur } from "@/lib/payments/ledger";
import {
  excessPatch,
  hasOverpaidDebt,
  markDialogFigures,
  markNowEur,
  onlinePayment,
  overpaidOwed,
  refundOpen,
  refundPatch,
  refundState,
  refundView,
  refundedEur,
  type PaymentEntry,
  type RefundBooking,
} from "./refund-rules";

/**
 * The EXCESS of an overpayment in the refund rules: a booking that stays paid
 * and confirmed, whose first payment was for more than its price. Only the
 * excess is owed; it is read apart from the cancellation's own words, and
 * marking it returned never touches the price.
 */

const O1 = "790098209516";
const O3 = "790098255555";

const confirmed70: RefundBooking = {
  status: "confirmed",
  payment_status: "paid",
  payment_mode: "full",
  amount_paid_eur: "70.00",
  stripe_session_id: O1,
  balance_settled_method: null,
};

let clock = 0;
const entry = (
  event: string,
  amountEur: number,
  extra: Partial<PaymentEntry> = {},
): PaymentEntry => ({
  event,
  actor_role: "system",
  provider_id: null,
  payload: { amountEur },
  created_at: new Date(Date.UTC(2026, 10, 28, 0, clock++)).toISOString(),
  ...extra,
});
const redsysPaid = (amountEur: number, order = O1) =>
  entry("paid", amountEur, { provider_id: order });
/** The debt `overpaidEvents` writes for the excess. */
const excessOwed = (amountEur: number, order = O1, priceEur = 63) =>
  entry("refund_owed", amountEur, {
    provider_id: order,
    payload: { amountEur, orderId: order, reason: "overpaid", priceEur },
  });
/** What `markBookingRefunded` writes when the excess is returned. */
const excessReturned = (amountEur: number, order = O1) =>
  entry("refunded", amountEur, {
    actor_role: "admin",
    provider_id: order,
    payload: { amountEur, orderId: order, reason: "overpaid" },
  });

const owedState = (booking: RefundBooking, entries: PaymentEntry[]) =>
  refundState(booking, entries, onlinePayment(booking, entries));

describe("an excess on a booking that stays paid", () => {
  const entries = [redsysPaid(70), excessOwed(7)];

  it("is an open refund even though the booking is not cancelled", () => {
    expect(refundOpen({ status: "confirmed" }, entries)).toBe(true);
    // The reason says it is not the slot-taken refund of a live booking, which
    // stays closed (the existing rule).
    expect(
      refundOpen({ status: "confirmed" }, [
        redsysPaid(70),
        entry("refund_owed", 70, {
          payload: { amountEur: 70, reason: "slot_taken" },
        }),
      ]),
    ).toBe(false);
    expect(refundOpen({ status: "confirmed" }, [redsysPaid(70)])).toBe(false);
  });

  it("is shown as the EXCESS owed, flagged so the screen says she paid too much", () => {
    expect(owedState(confirmed70, entries)).toEqual({
      kind: "owed",
      amountEur: 7,
      overpaid: true,
    });
  });

  it("an administrator may mark exactly that; staff may not", () => {
    const admin = refundView(confirmed70, entries, true);
    expect(admin).toMatchObject({
      orderId: O1,
      onlineEur: 70,
      state: { kind: "owed", amountEur: 7, overpaid: true },
      canMark: true,
      markableNowEur: 7,
      // What it could return if it were CANCELLED stays what the edit screen
      // reads: the whole payment.
      refundableEur: 70,
      duplicates: [],
    });
    expect(refundView(confirmed70, entries, false).canMark).toBe(false);
  });

  it("can never mark the price: the cap is the excess, not the whole payment", () => {
    expect(markNowEur(confirmed70, entries)).toBe(7);
    // No excess, no cap to speak of: a live booking marks nothing.
    expect(markNowEur(confirmed70, [redsysPaid(70)])).toBe(0);
  });

  it("returning it lowers the booking to its price and leaves it paid", () => {
    const patch = refundPatch(confirmed70, 7, 0);
    expect(patch).toEqual({ amount_paid_eur: 63 });
    expect("payment_status" in patch).toBe(false);

    const after: RefundBooking = { ...confirmed70, amount_paid_eur: "63.00" };
    const done = [...entries, excessReturned(7)];
    expect(refundOpen(after, done)).toBe(false);
    expect(markNowEur(after, done)).toBe(0);
    expect(refundView(after, done, true).canMark).toBe(false);
    expect(owedState(after, done)).toEqual({ kind: "refunded", amountEur: 7 });
    // The ledger and "pagado hasta la fecha" count only what the centre keeps.
    expect(heldEur({ payment_status: "paid", amount_paid_eur: 70 })).toBe(70);
    expect(heldEur(after)).toBe(63);
  });

  it("a part of it leaves the rest owed", () => {
    const after: RefundBooking = { ...confirmed70, amount_paid_eur: "67.00" };
    const done = [...entries, excessReturned(3)];
    expect(owedState(after, done)).toEqual({
      kind: "owed",
      amountEur: 4,
      overpaid: true,
    });
    expect(markNowEur(after, done)).toBe(4);
  });

  it("is never more than the booking still holds", () => {
    const held5: RefundBooking = { ...confirmed70, amount_paid_eur: "5.00" };
    expect(owedState(held5, entries)).toEqual({
      kind: "owed",
      amountEur: 5,
      overpaid: true,
    });
  });

  it("is not an excess once the whole payment is refunded", () => {
    const refunded: RefundBooking = {
      ...confirmed70,
      payment_status: "refunded",
      amount_paid_eur: "70.00",
    };
    const done = [...entries, entry("refunded", 70, { actor_role: "admin" })];
    expect(owedState(refunded, done)).toEqual({
      kind: "refunded",
      amountEur: 70,
    });
    expect(markNowEur(refunded, done)).toBe(0);
  });

  it("an entry that records a doubt (status failed) is not a debt", () => {
    const doubt = entry("refund_owed", 7, {
      provider_id: O1,
      status: "failed",
      payload: { amountEur: 7, reason: "overpaid" },
    });
    expect(refundOpen({ status: "confirmed" }, [redsysPaid(70), doubt])).toBe(
      false,
    );
  });

  it("is not a duplicate: it never reaches the duplicate list", () => {
    expect(refundView(confirmed70, entries, true).duplicates).toEqual([]);
  });
});

describe("the excess does not follow the cancellation's words", () => {
  const cancelled: RefundBooking = { ...confirmed70, status: "cancelled" };

  it("a late cancellation with no refund does not waive what she overpaid", () => {
    const entries = [
      redsysPaid(70),
      excessOwed(7),
      entry("refund_waived", 70, { actor_role: "admin" }),
    ];
    expect(owedState(cancelled, entries)).toEqual({
      kind: "owed",
      amountEur: 7,
      overpaid: true,
    });
    // A cancelled booking still lets the team return the whole payment.
    expect(markNowEur(cancelled, entries)).toBe(70);
    expect(refundView(cancelled, entries, true).canMark).toBe(true);
  });

  it("a cancellation in advance owes the whole payment, which already includes it", () => {
    const entries = [
      redsysPaid(70),
      excessOwed(7),
      entry("refund_owed", 70, {
        provider_id: O1,
        payload: { amountEur: 70, reason: "in_advance" },
      }),
    ];
    expect(owedState(cancelled, entries)).toEqual({
      kind: "owed",
      amountEur: 70,
    });
  });
});

describe("what is owed on several payments", () => {
  it("adds the excess of each order and names the latest order", () => {
    const entries = [
      redsysPaid(70, O1),
      excessOwed(7, O1),
      excessOwed(2.5, O3),
    ];
    expect(overpaidOwed(entries)).toEqual({ owedCents: 950, orderId: O3 });
  });

  it("is nothing for a booking with none", () => {
    expect(overpaidOwed([redsysPaid(70)])).toEqual({
      owedCents: 0,
      orderId: null,
    });
  });
});

describe("a deposit-era booking is never an excess", () => {
  it("a partial payment on a deposit booking owes nothing and opens nothing", () => {
    const deposit: RefundBooking = {
      status: "confirmed",
      payment_status: "deposit_paid",
      payment_mode: "deposit",
      amount_paid_eur: "65.00",
      stripe_session_id: O1,
      balance_settled_method: null,
    };
    const entries = [redsysPaid(65)];
    expect(refundOpen(deposit, entries)).toBe(false);
    expect(owedState(deposit, entries)).toEqual({ kind: "none" });
    expect(refundView(deposit, entries, true).canMark).toBe(false);
  });
});

describe("excessPatch: returning an excess on a booking that stays paid", () => {
  const owed = [redsysPaid(70), excessOwed(7)];

  it("lowers the amount to the price and nothing else", () => {
    const patch = excessPatch(confirmed70, owed, 7);
    expect(patch).toEqual({ amount_paid_eur: 63 });
    expect(patch).not.toHaveProperty("payment_status");
  });

  it("a part lowers it by that part", () => {
    expect(excessPatch(confirmed70, owed, 3)).toEqual({ amount_paid_eur: 67 });
  });

  it("never below the price, however much is marked", () => {
    expect(excessPatch(confirmed70, owed, 20)).toEqual({ amount_paid_eur: 63 });
    // Staff already took it to 65: only the 2 that is still above the price.
    expect(
      excessPatch({ ...confirmed70, amount_paid_eur: "65.00" }, owed, 7),
    ).toEqual({ amount_paid_eur: 63 });
  });

  it("leaves an amount staff already fixed by hand exactly where it is", () => {
    expect(
      excessPatch({ ...confirmed70, amount_paid_eur: "63.00" }, owed, 7),
    ).toEqual({ amount_paid_eur: 63 });
  });

  it("never raises an amount that is under the price, nor turns it into a refund", () => {
    const patch = excessPatch(
      { ...confirmed70, amount_paid_eur: "5.00" },
      owed,
      5,
    );
    expect(patch).toEqual({ amount_paid_eur: 5 });
    expect(patch).not.toHaveProperty("payment_status");
  });

  it("measures against the price the excess was judged at, else the booking's own", () => {
    // The entry says 63: the booking's own price (now 80) does not matter.
    expect(excessPatch({ ...confirmed70, price_eur: 80 }, owed, 7)).toEqual({
      amount_paid_eur: 63,
    });
    // An entry without a price: the booking's.
    const bare = [
      redsysPaid(70),
      entry("refund_owed", 7, {
        provider_id: O1,
        payload: { amountEur: 7, reason: "overpaid" },
      }),
    ];
    expect(
      excessPatch({ ...confirmed70, price_eur: "63.00" }, bare, 7),
    ).toEqual({ amount_paid_eur: 63 });
    // Neither: nothing can be said to be above a price nobody knows.
    expect(excessPatch(confirmed70, bare, 7)).toEqual({ amount_paid_eur: 70 });
  });

  it("works in cents", () => {
    const owed1 = [redsysPaid(64.1), excessOwed(1.1)];
    expect(
      excessPatch({ ...confirmed70, amount_paid_eur: "64.10" }, owed1, 1.1),
    ).toEqual({ amount_paid_eur: 63 });
  });
});

describe("hasOverpaidDebt: one debt per Redsys order", () => {
  it("is true for the order that owes, false for another or for none", () => {
    const entries = [redsysPaid(70), excessOwed(7, O1)];
    expect(hasOverpaidDebt(entries, O1)).toBe(true);
    expect(hasOverpaidDebt(entries, O3)).toBe(false);
    expect(hasOverpaidDebt([redsysPaid(70)], O1)).toBe(false);
  });

  it("ignores a debt that is not an excess, and a doubt", () => {
    const cancel = entry("refund_owed", 70, {
      provider_id: O1,
      payload: { amountEur: 70, reason: "in_advance" },
    });
    const doubt = entry("refund_owed", 7, {
      provider_id: O1,
      status: "failed",
      payload: { amountEur: 7, reason: "overpaid" },
    });
    expect(hasOverpaidDebt([cancel, doubt], O1)).toBe(false);
  });
});

describe("a return cannot exceed the debt it clears", () => {
  const owed = [redsysPaid(70), excessOwed(7)];

  it("two returns of the same excess (a double press that raced) count once", () => {
    const entries = [...owed, excessReturned(7), excessReturned(7)];
    expect(refundedEur(entries)).toBe(7);
    const after: RefundBooking = { ...confirmed70, amount_paid_eur: "63.00" };
    expect(owedState(after, entries)).toEqual({
      kind: "refunded",
      amountEur: 7,
    });
    // What a later cancellation can still return: 63, not 56.
    expect(refundView(after, entries, true).refundableEur).toBe(63);
    expect(refundView(after, entries, true).canMark).toBe(false);
  });

  it("an ordinary return is never clamped: only the ones tagged as an excess are", () => {
    const entries = [
      ...owed,
      entry("refunded", 7, { actor_role: "admin", provider_id: O1 }),
      excessReturned(7),
      excessReturned(7),
    ];
    expect(refundedEur(entries)).toBe(14);
  });

  it("a return of less than was owed counts what it says", () => {
    expect(refundedEur([...owed, excessReturned(3)])).toBe(3);
  });

  it("with no debt on record, a tagged return counts for nothing", () => {
    expect(refundedEur([redsysPaid(70), excessReturned(7)])).toBe(0);
  });
});

describe("an excess that was returned some other way is not owed again", () => {
  // Cancelled: the whole 70 is owed (it includes the 7), the team marks
  // exactly 7 as an ordinary partial return, then the booking is brought back.
  const cancelledOwed = entry("refund_owed", 70, {
    provider_id: O1,
    payload: { amountEur: 70, reason: "in_advance" },
  });
  const ordinary7 = entry("refunded", 7, {
    actor_role: "admin",
    provider_id: O1,
    payload: { amountEur: 7 },
  });
  const reactivated = entry("refund_waived", 63, {
    actor_role: "admin",
    payload: { amountEur: 63, reason: "reactivated" },
  });
  const held63: RefundBooking = { ...confirmed70, amount_paid_eur: "63.00" };

  it("while cancelled the cancellation owes the rest, as always", () => {
    const entries = [redsysPaid(70), excessOwed(7), cancelledOwed, ordinary7];
    expect(owedState({ ...held63, status: "cancelled" }, entries)).toEqual({
      kind: "owed",
      amountEur: 63,
    });
  });

  it("once brought back, the excess does not reappear: the books no longer hold it", () => {
    const entries = [
      redsysPaid(70),
      excessOwed(7),
      cancelledOwed,
      ordinary7,
      reactivated,
    ];
    expect(owedState(held63, entries)).toEqual({
      kind: "refunded",
      amountEur: 7,
    });
    expect(refundOpen(held63, entries)).toBe(false);
    expect(markNowEur(held63, entries)).toBe(0);
    expect(refundView(held63, entries, true).canMark).toBe(false);
  });

  it("a hand-fixed amount does not hide it: nothing was returned, so it is still owed", () => {
    // Staff set the amount to the price; the 7 never went back.
    const entries = [redsysPaid(70), excessOwed(7)];
    expect(owedState(held63, entries)).toEqual({
      kind: "owed",
      amountEur: 7,
      overpaid: true,
    });
    expect(markNowEur(held63, entries)).toBe(7);
  });

  it("an excess entry that carries no price is not capped: nothing can be said to be above it", () => {
    const entries = [
      redsysPaid(70),
      entry("refund_owed", 7, {
        provider_id: O1,
        payload: { amountEur: 7, orderId: O1, reason: "overpaid" },
      }),
      cancelledOwed,
      ordinary7,
      reactivated,
    ];
    expect(owedState(held63, entries)).toMatchObject({ overpaid: true });
  });
});

describe("the dialog of Marcar como reembolsado opens with what can be marked NOW", () => {
  const view = (over: Partial<ReturnType<typeof refundView>>) => ({
    ...refundView(confirmed70, [redsysPaid(70), excessOwed(7)], true),
    ...over,
  });

  it("an excess on a live booking: starts at 7 and allows no more, though the booking could return 70 if cancelled", () => {
    const v = view({});
    expect(v.refundableEur).toBe(70);
    expect(markDialogFigures(v)).toEqual({ amountEur: 7, maxEur: 7 });
  });

  it("with nothing owed it starts at what can be marked now, not at what a cancellation could return", () => {
    const v = view({
      state: { kind: "none" },
      refundableEur: 70,
      markableNowEur: 5,
    });
    expect(markDialogFigures(v)).toEqual({ amountEur: 5, maxEur: 5 });
  });

  it("a cancelled booking is unchanged: what is owed, up to everything refundable", () => {
    const entries = [
      redsysPaid(100),
      entry("refund_owed", 100, { payload: { amountEur: 100 } }),
    ];
    const cancelled: RefundBooking = {
      ...confirmed70,
      status: "cancelled",
      amount_paid_eur: "100.00",
    };
    expect(markDialogFigures(refundView(cancelled, entries, true))).toEqual({
      amountEur: 100,
      maxEur: 100,
    });
  });
});
