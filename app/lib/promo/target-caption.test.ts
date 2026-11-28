import { describe, expect, test } from "bun:test";
import { targetCaption } from "./target-caption";

/**
 * What the picture says about where the button leads: the booking page when
 * there is no address, the address as typed when it is a valid one, a warning
 * when it is not; and, apart, the coupon the button keeps for the payment step.
 */

describe("where the button leads", () => {
  test("no address leads to booking, by default", () => {
    expect(targetCaption("", null)).toEqual({
      kind: "booking",
      keepsCode: null,
    });
    expect(targetCaption("   ", null)).toEqual({
      kind: "booking",
      keepsCode: null,
    });
  });

  test.each(["/es/reserva", "/wellness?x=1#top", "https://example.com/oferta"])(
    "%s is said as typed",
    (address) => {
      expect(targetCaption(address, null)).toEqual({
        kind: "address",
        address,
        keepsCode: null,
      });
      // Space around it is not part of it.
      expect(targetCaption(`  ${address}  `, null)).toMatchObject({ address });
    },
  );

  test.each([
    "http://example.com",
    "javascript:alert(1)",
    "//example.com",
    "example.com",
    "/a b",
  ])(
    "%s is not an address: the picture says so and does not call it a destination",
    (typed) => {
      expect(targetCaption(typed, null)).toEqual({
        kind: "invalid",
        keepsCode: null,
      });
    },
  );
});

describe("the coupon it keeps", () => {
  test("is told whatever the button's address: the code is saved and then the visitor goes where she is told", () => {
    expect(targetCaption("", "BIENVENIDA10")).toEqual({
      kind: "booking",
      keepsCode: "BIENVENIDA10",
    });
    expect(targetCaption("/es/reserva", "BIENVENIDA10")).toEqual({
      kind: "address",
      address: "/es/reserva",
      keepsCode: "BIENVENIDA10",
    });
    expect(targetCaption("https://example.com", "BIENVENIDA10")).toMatchObject({
      keepsCode: "BIENVENIDA10",
    });
    expect(targetCaption("javascript:x", "BIENVENIDA10")).toMatchObject({
      kind: "invalid",
      keepsCode: "BIENVENIDA10",
    });
  });

  test("no coupon, nothing kept (an empty code is none)", () => {
    expect(targetCaption("/es/reserva", null).keepsCode).toBeNull();
    expect(targetCaption("/es/reserva", "").keepsCode).toBeNull();
  });
});
