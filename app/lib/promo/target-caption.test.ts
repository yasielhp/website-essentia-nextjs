import { afterEach, beforeEach, describe, expect, test } from "bun:test";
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

  test.each(["/es/reserva", "/wellness?x=1#top"])(
    "%s, an address on this site, is said as typed and stays in the tab",
    (address) => {
      expect(targetCaption(address, null)).toEqual({
        kind: "address",
        address,
        newTab: false,
        keepsCode: null,
      });
      // Space around it is not part of it.
      expect(targetCaption(`  ${address}  `, null)).toMatchObject({ address });
    },
  );

  test("another site's full address is said as typed and says it opens a new tab", () => {
    expect(targetCaption("https://example.com/oferta", null)).toEqual({
      kind: "address",
      address: "https://example.com/oferta",
      newTab: true,
      keepsCode: null,
    });
  });

  describe("a full address of this site's own host", () => {
    const original = process.env.NEXT_PUBLIC_APP_URL;
    beforeEach(() => {
      process.env.NEXT_PUBLIC_APP_URL = "https://www.essentia.example";
    });
    afterEach(() => {
      if (original === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
      else process.env.NEXT_PUBLIC_APP_URL = original;
    });

    test("is said as the path it goes to, in the same tab (not as a new-tab link)", () => {
      expect(
        targetCaption("https://essentia.example/es/bienestar?x=1#a", null),
      ).toEqual({
        kind: "address",
        address: "/es/bienestar?x=1#a",
        newTab: false,
        keepsCode: null,
      });
    });
  });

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
      newTab: false,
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
