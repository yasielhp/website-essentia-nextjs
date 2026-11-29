import { describe, expect, test } from "bun:test";
import { codeFromSearch } from "@/lib/coupons/applied-code";
import { promoBookingHref } from "./booking-href";

/**
 * The window's button, executed: the router's real helper builds the address,
 * in each language, and the booking page's own reader gets the code back out
 * of it.
 */

describe("where the window's button goes", () => {
  test("the booking page of each language, with the code as ?cupon=", () => {
    expect(promoBookingHref("en", "BIENVENIDA10")).toBe(
      "/booking?cupon=BIENVENIDA10",
    );
    expect(promoBookingHref("es", "BIENVENIDA10")).toBe(
      "/es/reserva?cupon=BIENVENIDA10",
    );
  });

  test("with no coupon it is the plain booking page", () => {
    expect(promoBookingHref("en", null)).toBe("/booking");
    expect(promoBookingHref("es", null)).toBe("/es/reserva");
  });

  test("the booking page's reader takes the same code back out of the address", () => {
    for (const lang of ["en", "es"] as const) {
      const href = promoBookingHref(lang, "BIENVENIDA10");
      const search = href.slice(href.indexOf("?"));
      expect(codeFromSearch(search)).toBe("BIENVENIDA10");
      expect(
        codeFromSearch(new URL(href, "https://essentia.test").searchParams),
      ).toBe("BIENVENIDA10");
    }
    // A code with the characters a code may have survives the trip.
    const href = promoBookingHref("es", "SPRING_2026-A");
    expect(codeFromSearch(href.slice(href.indexOf("?")))).toBe("SPRING_2026-A");
  });
});
