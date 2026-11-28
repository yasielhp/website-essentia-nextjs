import { describe, expect, test } from "bun:test";
import {
  bookingHref,
  COUPONS_PATH,
  couponHref,
  newCouponHref,
  promoModalHref,
} from "./routes";

describe("the addresses of the coupon screens", () => {
  test("the list, the new coupon and one coupon sit under the same section", () => {
    expect(COUPONS_PATH).toBe("/dashboard/coupons");
    expect(newCouponHref()).toBe("/dashboard/coupons/new");
    expect(couponHref("3f1c2b8e-5a47-4d0e-9a52-7b6f0c1d2e34")).toBe(
      "/dashboard/coupons/3f1c2b8e-5a47-4d0e-9a52-7b6f0c1d2e34",
    );
  });

  test("the promotional window's page sits under Coupons, on a fixed segment", () => {
    expect(promoModalHref()).toBe("/dashboard/coupons/popup");
  });

  test("an id is encoded, so a link built from anything cannot leave the section", () => {
    expect(couponHref("../settings")).toBe("/dashboard/coupons/..%2Fsettings");
    expect(bookingHref("a/b?c")).toBe("/dashboard/bookings/a%2Fb%3Fc");
  });

  test("the uses panel links to the booking's own page", () => {
    expect(bookingHref("abc")).toBe("/dashboard/bookings/abc");
  });
});
