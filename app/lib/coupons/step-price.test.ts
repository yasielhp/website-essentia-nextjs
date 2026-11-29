import { describe, expect, test } from "bun:test";
import type { PreviewCouponOk } from "./preview";
import { priceBlock } from "./step-price";

const APPLIED: PreviewCouponOk = {
  ok: true,
  code: "BIENVENIDA10",
  discountType: "percent",
  discountValue: 10,
  listCents: 7000,
  chargeCents: 6300,
  couponDiscountCents: 700,
  onlineDiscountCents: 350,
  source: "coupon",
  couponBeaten: false,
};
const BEATEN: PreviewCouponOk = {
  ...APPLIED,
  couponDiscountCents: 350,
  onlineDiscountCents: 700,
  source: "online",
  couponBeaten: true,
};

describe("with no answer about a coupon, the block is what it has always been", () => {
  test("the price, the online discount when there is one, and what `fullPaymentCharge` charges", () => {
    expect(
      priceBlock({ normal: { listEur: 70, chargeEur: 66.5 }, preview: null }),
    ).toEqual({
      listEur: 70,
      onlineDiscountEur: 3.5,
      couponDiscountEur: 0,
      totalEur: 66.5,
      source: "normal",
    });
  });

  test("with no online discount there is no line for it", () => {
    expect(
      priceBlock({ normal: { listEur: 70, chargeEur: 70 }, preview: null })
        ?.onlineDiscountEur,
    ).toBe(0);
  });

  test("the discount is to the cent: 81 less 5% is 3.85, not 3.8500000000000085", () => {
    const block = priceBlock({
      normal: { listEur: 81, chargeEur: 77.15 },
      preview: null,
    });
    expect(block?.onlineDiscountEur).toBe(3.85);
  });

  test("nothing known, nothing drawn", () => {
    expect(priceBlock({ normal: null, preview: null })).toBeNull();
  });
});

describe("with the server's answer, every figure is its cents", () => {
  test("a coupon that applies: its line, no online line, the server's total", () => {
    expect(
      priceBlock({
        normal: { listEur: 70, chargeEur: 66.5 },
        preview: APPLIED,
      }),
    ).toEqual({
      listEur: 70,
      onlineDiscountEur: 0,
      couponDiscountEur: 7,
      totalEur: 63,
      source: "coupon",
    });
  });

  test("a coupon the online discount beat: the online line, no coupon line, the server's total", () => {
    expect(
      priceBlock({ normal: { listEur: 70, chargeEur: 66.5 }, preview: BEATEN }),
    ).toEqual({
      listEur: 70,
      onlineDiscountEur: 7,
      couponDiscountEur: 0,
      totalEur: 63,
      source: "online",
    });
  });

  test("the Price is the server's too, so the three lines add up even if the form's own read of the price is out of date", () => {
    const block = priceBlock({
      normal: { listEur: 65, chargeEur: 65 },
      preview: APPLIED,
    })!;
    expect(block.listEur).toBe(70);
    expect(block.listEur - block.couponDiscountEur).toBeCloseTo(
      block.totalEur,
      10,
    );
  });

  test("a fixed coupon is shown in the cents the server says, however they come out", () => {
    const fixed: PreviewCouponOk = {
      ...APPLIED,
      discountType: "fixed",
      discountValue: 435,
      listCents: 8100,
      chargeCents: 7665,
      couponDiscountCents: 435,
      onlineDiscountCents: 0,
    };
    const block = priceBlock({ normal: null, preview: fixed })!;
    expect(block.couponDiscountEur).toBe(4.35);
    expect(block.totalEur).toBe(76.65);
  });

  test("a preview is enough: the form does not need to know the price itself", () => {
    expect(priceBlock({ normal: null, preview: APPLIED })?.totalEur).toBe(63);
  });
});
