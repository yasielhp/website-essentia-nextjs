import { describe, expect, test } from "bun:test";
import {
  EMPTY_PAYMENT,
  NEW_PAYMENT,
  type PaymentValue,
} from "../_shared/payment-fields";
import {
  formInitial,
  formReducer,
  type FormAction,
  type FormState,
} from "./form-state";
import {
  hasCounterMoney,
  payLinkAvailable,
  payLinkBlocker,
  type PayLinkDraft,
} from "./pay-link";

/**
 * When the desk may charge a booking by payment link, and how the form drops
 * the switch when a change takes away what it needed. The server answers
 * `invalid` to anything else (`createDeskBookingCore`), so these are the same
 * rules, asked first.
 */

const ready: PayLinkDraft = {
  location: "centro",
  tierId: "tier-1",
  selectedDate: new Date(2099, 5, 10),
  selectedTime: "10:30",
  bonusId: null,
  payment: EMPTY_PAYMENT,
};

describe("payLinkBlocker", () => {
  test("the centre, a session type, an hour, no bonus and no money: allowed", () => {
    expect(payLinkBlocker(ready)).toBeNull();
    expect(payLinkAvailable(ready)).toBe(true);
  });

  test("another place is the first thing in the way", () => {
    for (const location of ["habitacion", "domicilio", ""] as const) {
      expect(payLinkBlocker({ ...ready, location })).toBe("not_centre");
    }
    // Ahead of everything else that is wrong.
    expect(
      payLinkBlocker({
        ...ready,
        location: "domicilio",
        tierId: "",
        bonusId: "b-1",
      }),
    ).toBe("not_centre");
  });

  test("no session type, no day, no hour", () => {
    expect(payLinkBlocker({ ...ready, tierId: "" })).toBe("no_tier");
    expect(payLinkBlocker({ ...ready, selectedDate: null })).toBe("no_hour");
    expect(payLinkBlocker({ ...ready, selectedTime: "" })).toBe("no_hour");
  });

  test("a bonus in use", () => {
    expect(payLinkBlocker({ ...ready, bonusId: "b-1" })).toBe("bonus");
  });

  test("money noted at the counter, whatever way it is noted", () => {
    const paid: PaymentValue = {
      status: "paid",
      amountPaid: "70",
      method: "cash",
    };
    expect(payLinkBlocker({ ...ready, payment: paid })).toBe("money");
    // «Pagado» with nothing typed is still a choice the link would replace.
    expect(
      payLinkBlocker({
        ...ready,
        payment: { status: "paid", amountPaid: "", method: "" },
      }),
    ).toBe("money");
    // «Pendiente» collects nothing, whatever is left in the amount field
    // (the booking is written with 0, as `createBooking` does).
    expect(
      payLinkBlocker({
        ...ready,
        payment: { status: "pending", amountPaid: "20", method: "" },
      }),
    ).toBeNull();
  });

  test("hasCounterMoney reads the same", () => {
    expect(hasCounterMoney(EMPTY_PAYMENT)).toBe(false);
    expect(
      hasCounterMoney({ status: "deposit_paid", amountPaid: "", method: "" }),
    ).toBe(true);
    expect(
      hasCounterMoney({ status: "pending", amountPaid: "abc", method: "" }),
    ).toBe(false);
  });
});

describe("the form's reducer keeps the switch honest", () => {
  const base: FormState = {
    ...formInitial,
    serviceId: "svc-1",
    tierId: "tier-1",
    location: "centro",
    selectedDate: new Date(2099, 5, 10),
    selectedTime: "10:30",
  };
  const on = formReducer(base, { type: "SET_PAY_LINK", value: true });
  const run = (state: FormState, action: FormAction) =>
    formReducer(state, action);

  test("it starts off, and turning it on takes the counter's money away", () => {
    expect(formInitial.payLink).toBe(false);
    expect(on.payLink).toBe(true);
    // Back to nothing chosen, so it is asked again if the link is turned off.
    expect(on.payment).toEqual(NEW_PAYMENT);
  });

  test("it will not turn on while the booking cannot be charged that way", () => {
    for (const blocked of [
      { ...base, location: "habitacion" as const },
      { ...base, tierId: "" },
      { ...base, selectedTime: "" },
      {
        ...base,
        payment: { status: "paid", amountPaid: "70", method: "" } as const,
      },
    ]) {
      const next = run(blocked, { type: "SET_PAY_LINK", value: true });
      expect(next.payLink).toBe(false);
      // Nothing else was touched: the money typed is still there.
      expect(next.payment).toEqual(blocked.payment);
    }
  });

  test("turning it off changes only the switch", () => {
    const off = run(on, { type: "SET_PAY_LINK", value: false });
    expect(off).toEqual({ ...on, payLink: false });
  });

  test("another place turns it off", () => {
    expect(run(on, { type: "SET_LOCATION", value: "habitacion" }).payLink).toBe(
      false,
    );
    expect(run(on, { type: "SET_LOCATION", value: "domicilio" }).payLink).toBe(
      false,
    );
  });

  test("money entered turns it off", () => {
    const next = run(on, {
      type: "SET_PAYMENT",
      value: { status: "paid", amountPaid: "70", method: "cash" },
    });
    expect(next.payLink).toBe(false);
    expect(next.payment.amountPaid).toBe("70");
  });

  test("losing the hour, the session type or the service turns it off", () => {
    // Picking another day clears the hour.
    expect(
      run(on, { type: "SET_DATE", value: new Date(2099, 5, 11) }).payLink,
    ).toBe(false);
    expect(run(on, { type: "RESET_TIERS" }).payLink).toBe(false);
    expect(run(on, { type: "SET_SERVICE", id: "svc-2" }).payLink).toBe(false);
  });

  test("a change that keeps what it needs leaves it on", () => {
    expect(run(on, { type: "SET_NOTES", value: "x" }).payLink).toBe(true);
    expect(run(on, { type: "SET_TIME", value: "11:00" }).payLink).toBe(true);
    expect(run(on, { type: "SET_STAFF", value: "s-2" }).payLink).toBe(true);
    expect(run(on, { type: "SET_LOCATION", value: "centro" }).payLink).toBe(
      true,
    );
  });

  test("anything that may bring a bonus turns it off, and so does the bonus", () => {
    expect(run(on, { type: "TOGGLE_BONUS" }).payLink).toBe(false);
    expect(run(on, { type: "CLEAR_CONTACT" }).payLink).toBe(false);
    expect(run(on, { type: "NEW_CLIENT" }).payLink).toBe(false);
  });

  test("while it is off, other changes leave it off and the state as it was", () => {
    const next = run(base, { type: "SET_NOTES", value: "hola" });
    expect(next.payLink).toBe(false);
    expect(next).toEqual({ ...base, notes: "hola" });
  });
});
