import { describe, expect, it } from "bun:test";
import { amountOverpaid, paymentStatusAfter } from "./amounts";

/**
 * What a booking holds ABOVE its price (`amountOverpaid`), the figure the
 * Redsys webhook turns into a refund owed. Cents inside, euros out.
 */
describe("amountOverpaid", () => {
  it("is nothing when the money is exactly the price", () => {
    expect(amountOverpaid(63, 63)).toBe(0);
    expect(amountOverpaid(99.99, 99.99)).toBe(0);
  });

  it("is the difference when she paid more: 70 against 63 leaves 7", () => {
    expect(amountOverpaid(63, 70)).toBe(7);
  });

  it("notices ONE cent", () => {
    expect(amountOverpaid(63, 63.01)).toBe(0.01);
  });

  it("is computed in cents: 64,10 against 63 is 1,10, not 1.0999999999999943", () => {
    expect(64.1 - 63).not.toBe(1.1);
    expect(amountOverpaid(63, 64.1)).toBe(1.1);
    // The same trap at the other end of the scale.
    expect(amountOverpaid(0.1, 0.3)).toBe(0.2);
  });

  it("is nothing when she paid less: a deposit that is still short of the price", () => {
    expect(amountOverpaid(130, 65)).toBe(0);
    expect(amountOverpaid(63, 62.99)).toBe(0);
  });

  it("never flags a row with no price: an old booking recorded none", () => {
    expect(amountOverpaid(null, 70)).toBe(0);
    expect(amountOverpaid(0, 70)).toBe(0);
    expect(amountOverpaid(-5, 70)).toBe(0);
  });

  it("says nothing about a booking that holds no money", () => {
    expect(amountOverpaid(63, 0)).toBe(0);
    expect(amountOverpaid(63, null)).toBe(0);
  });

  it("does not change what the booking's state is: more than the price still reads as paid", () => {
    expect(paymentStatusAfter(70, 63)).toBe("paid");
  });
});
