import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDrawableTarget, promoTarget } from "./target";

/**
 * Where the window's button goes: today's booking link when there is no
 * address, exactly the typed path (same tab) for an address of this site, a
 * new-tab https link for a full one, and NOTHING for an address that is not
 * one the setting could hold.
 */

const none = (locale: "en" | "es", code: string | null = null) =>
  promoTarget({ href: null, code, locale });

describe("with no address of its own", () => {
  test("the booking page of her language, with the coupon's code when the window carries one", () => {
    expect(none("es", "BIENVENIDA10")).toEqual({
      href: "/es/reserva?cupon=BIENVENIDA10",
      external: false,
    });
    expect(none("en", "BIENVENIDA10")).toEqual({
      href: "/booking?cupon=BIENVENIDA10",
      external: false,
    });
  });

  test("and with no coupon, the booking page alone", () => {
    expect(none("es")).toEqual({ href: "/es/reserva", external: false });
    expect(none("en")).toEqual({ href: "/booking", external: false });
  });

  test("an empty address is none, whichever way it arrives", () => {
    expect(promoTarget({ href: "", code: null, locale: "en" })).toEqual(
      none("en"),
    );
  });
});

describe("with an address on this site", () => {
  test.each([
    "/es/reserva",
    "/booking",
    "/wellness/manual-therapies",
    "/es/reserva?servicio=drenaje&x=1",
    "/wellness#tratamientos",
    "/wellness?x=1#top",
    "/",
  ])("%s is that path, as it is, in the same tab", (href) => {
    expect(promoTarget({ href, code: null, locale: "es" })).toEqual({
      href,
      external: false,
    });
  });

  test("it is exactly what was typed: no language prefix is added, none is taken away, and the coupon is not put in the address", () => {
    expect(
      promoTarget({ href: "/booking", code: "BIENVENIDA10", locale: "es" }),
    ).toEqual({ href: "/booking", external: false });
    expect(
      promoTarget({ href: "/es/reserva", code: "BIENVENIDA10", locale: "en" }),
    ).toEqual({ href: "/es/reserva", external: false });
    expect(
      promoTarget({
        href: "/x?cupon=OTRO",
        code: "BIENVENIDA10",
        locale: "es",
      }),
    ).toEqual({ href: "/x?cupon=OTRO", external: false });
  });
});

describe("with a full address", () => {
  test.each([
    "https://example.com",
    "https://example.com/oferta?x=1#top",
    "https://www.example.co.uk:8443/a/b",
  ])("%s is that address, for a new tab", (href) => {
    expect(promoTarget({ href, code: "BIENVENIDA10", locale: "es" })).toEqual({
      href,
      external: true,
    });
  });
});

describe("with an address that is not one the setting could hold", () => {
  test.each([
    "http://example.com",
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "mailto:hola@example.com",
    "//evil.example",
    "/\\evil.example",
    "example.com",
    " /es/reserva",
    "/es/reserva ",
    "/a b",
    '/a"b',
    "/a'b",
    "/a<b",
    "https://user:pass@example.com",
    "https://",
    `/${"a".repeat(500)}`,
  ])("%s is no target at all, whatever the coupon", (href) => {
    expect(promoTarget({ href, code: null, locale: "es" })).toBeNull();
    expect(
      promoTarget({ href, code: "BIENVENIDA10", locale: "en" }),
    ).toBeNull();
  });

  test("and it does not fall back to the booking page: a window nobody could trust is not shown", () => {
    expect(
      promoTarget({ href: "javascript:alert(1)", code: null, locale: "es" }),
    ).not.toEqual(none("es"));
  });
});

describe("what may be drawn as a link", () => {
  test("an address of the setting's kind, with the flag that says what it is", () => {
    expect(isDrawableTarget({ href: "/es/reserva", external: false })).toBe(
      true,
    );
    expect(
      isDrawableTarget({ href: "https://example.com", external: true }),
    ).toBe(true);
    expect(
      isDrawableTarget({ href: "/es/reserva?cupon=ABC", external: false }),
    ).toBe(true);
  });

  test("never an address that fails the rule, hostile or merely odd", () => {
    for (const href of [
      "javascript:alert(1)",
      "http://example.com",
      "//evil.example",
      "",
      "example.com",
      "/a b",
      "https://user:pass@example.com",
    ]) {
      expect(isDrawableTarget({ href, external: false })).toBe(false);
      expect(isDrawableTarget({ href, external: true })).toBe(false);
    }
  });

  test("and never one whose flag says the other thing: an outside address is never opened in the same tab, a path is never given the new tab", () => {
    expect(
      isDrawableTarget({ href: "https://example.com", external: false }),
    ).toBe(false);
    expect(isDrawableTarget({ href: "/es/reserva", external: true })).toBe(
      false,
    );
  });
});

test("the module imports only the rule of an address and the booking link, and nothing that reads a database", () => {
  const source = readFileSync(join(import.meta.dir, "target.ts"), "utf8");
  const imports = [...source.matchAll(/^import .* from "(.*)";$/gm)].map(
    (m) => m[1],
  );
  expect(imports).toEqual(["@/lib/promo/url", "./booking-href"]);
});
