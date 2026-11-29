import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  isPromoUrl,
  promoInternalPath,
  promoUrlKind,
  PROMO_URL_MAX,
} from "./url";

/**
 * The address the welcome window's button may lead to: none, an address on this
 * site, or a full https one, and nothing else. Every refusal here is one the
 * administrator reads as a field error; none is "fixed" into something else.
 */

const cp = (...codes: number[]) => String.fromCodePoint(...codes);

describe("none", () => {
  test("the empty string is valid and is no kind of address", () => {
    expect(isPromoUrl("")).toBe(true);
    expect(promoUrlKind("")).toBeNull();
  });

  test("whitespace alone is not 'none': the schema trims it, this does not", () => {
    for (const blank of [" ", "  ", "\t", "\n", cp(0x00a0), cp(0x3000)]) {
      expect(isPromoUrl(blank)).toBe(false);
    }
  });
});

describe("an address on this site", () => {
  test.each([
    "/",
    "/es/reserva",
    "/booking",
    "/es/bienestar/terapias-manuales",
    "/wellness/manual-therapies/lymphatic-drainage",
    "/booking?cupon=BIENVENIDA10",
    "/es/reserva?servicio=drenaje&x=1",
    "/wellness#tratamientos",
    "/wellness?x=1#top",
    "/a/b/c/",
    "/a//b",
    "/%2F%2Fhost",
    "/with%20space",
    "/a%0d%0ab",
    "/ñandú/café",
    "/a.b/c-d_e~f",
    "/a?b=c&d=e;f",
    "/a?redirect=https://example.com/x",
  ])("%s is internal", (value) => {
    expect(isPromoUrl(value)).toBe(true);
    expect(promoUrlKind(value)).toBe("internal");
  });

  test.each([
    ["two slashes: another site's address without its scheme", "//example.com"],
    ["two slashes and a path", "//example.com/path"],
    ["three slashes", "///example.com"],
    [
      "a slash and a backslash: browsers read it as two slashes",
      "/\\example.com",
    ],
    ["a backslash anywhere", "/a\\b"],
    ["a backslash first", "\\example.com"],
    ["a slash, a tab, a slash", "/\t/example.com"],
    ["a line break inside", "/a\nb"],
    ["a carriage return inside", "/a\rb"],
    ["a space inside", "/a b"],
    ["a space at the end", "/a "],
    ["a quote", '/a"b'],
    ["an apostrophe", "/a'b"],
    ["an angle bracket", "/a<b"],
    ["a closing angle bracket", "/a>b"],
    ["markup", "/<script>alert(1)</script>"],
    ["a NUL", "/a\u0000b"],
    ["a zero-width space", `/a${cp(0x200b)}b`],
    ["a right-to-left override", `/a${cp(0x202e)}b`],
    ["a lone surrogate", "/a\uD800b"],
  ])("%s is refused", (_why, value) => {
    expect(isPromoUrl(value)).toBe(false);
    expect(promoUrlKind(value)).toBeNull();
  });
});

describe("a full address", () => {
  test.each([
    "https://example.com",
    "https://example.com/",
    "https://example.com/path",
    "https://www.example.com/path?x=1&y=2#frag",
    "https://example.com:8443/path",
    "https://sub.domain.example.co.uk/a/b",
    "HTTPS://Example.COM/Path",
    "https://example.com?x=1",
    "https://example.com#frag",
    "https://example.com/a%0d%0ab",
    "https://127.0.0.1/x",
    "https://localhost:3000/x",
    "https://example.com/ñandú",
    "https://xn--caf-dma.example/",
    "https://café.example/",
  ])("%s is external", (value) => {
    expect(isPromoUrl(value)).toBe(true);
    expect(promoUrlKind(value)).toBe("external");
  });

  test.each([
    ["plain http", "http://example.com"],
    ["http with a path", "http://example.com/path"],
    ["no scheme at all, a bare host", "example.com"],
    ["a bare host and a path", "example.com/path"],
    ["www and no scheme", "www.example.com"],
    ["https with no host", "https://"],
    ["https with an empty host and a path", "https:///path"],
    ["https with only a port", "https://:8080"],
    ["https with a space in the host", "https://exa mple.com"],
    ["https with a tab", "https://exa\tmple.com"],
    ["credentials", "https://user:pass@example.com"],
    ["a user only", "https://user@example.com"],
    ["a password only", "https://:pass@example.com"],
    [
      "the lookalike: this site's name as the user of another",
      "https://essentia.example@evil.com",
    ],
    ["a backslash in the host part", "https://example.com\\@evil.com"],
    ["a backslash anywhere", "https://example.com/a\\b"],
    ["a quote", 'https://example.com/"x'],
    ["an apostrophe", "https://example.com/'x"],
    ["an angle bracket", "https://example.com/<x"],
    ["a newline", "https://example.com/\nx"],
    ["one slash after the scheme", "https:/example.com"],
    ["a scheme with a typo", "htps://example.com"],
    ["an unreadable port", "https://example.com:99999999/"],
    ["an unreadable host", "https://[::1"],
  ])("%s is refused", (_why, value) => {
    expect(isPromoUrl(value)).toBe(false);
    expect(promoUrlKind(value)).toBeNull();
  });
});

describe("every other scheme and shape", () => {
  test.each([
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    " javascript:alert(1)",
    "java\tscript:alert(1)",
    "javascript://%0aalert(1)",
    "data:text/html,<script>alert(1)</script>",
    "data:text/html;base64,PHNjcmlwdD4=",
    "vbscript:msgbox(1)",
    "mailto:hola@example.com",
    "tel:+34600000000",
    "sms:+34600000000",
    "ftp://example.com/file",
    "file:///etc/passwd",
    "blob:https://example.com/uuid",
    "about:blank",
    "ws://example.com",
    "wss://example.com",
    "intent://x#Intent;end",
    "?x=1",
    "#top",
    "./relative",
    "../up",
    "relative/path",
  ])("%s is refused", (value) => {
    expect(isPromoUrl(value)).toBe(false);
  });
});

describe("what is not text", () => {
  test("anything that is not a string is refused, and never throws", () => {
    for (const value of [
      undefined,
      null,
      0,
      1,
      true,
      {},
      [],
      ["/a"],
      () => "/",
    ]) {
      expect(isPromoUrl(value)).toBe(false);
      expect(promoUrlKind(value)).toBeNull();
    }
  });
});

describe("the length", () => {
  const path = (n: number) => `/${"a".repeat(n - 1)}`;

  test("the cap is 500 characters", () => {
    expect(PROMO_URL_MAX).toBe(500);
  });

  test("a path at the cap is valid, one over it is not", () => {
    expect(isPromoUrl(path(PROMO_URL_MAX))).toBe(true);
    expect(isPromoUrl(path(PROMO_URL_MAX + 1))).toBe(false);
  });

  test("a full address at the cap is valid, one over it is not", () => {
    const base = "https://example.com/";
    expect(isPromoUrl(base + "a".repeat(PROMO_URL_MAX - base.length))).toBe(
      true,
    );
    expect(isPromoUrl(base + "a".repeat(PROMO_URL_MAX - base.length + 1))).toBe(
      false,
    );
  });

  test("it counts characters: 500 emoji are 500, though they are 1000 UTF-16 units", () => {
    const emoji = "\u{1F600}".repeat(PROMO_URL_MAX - 1);
    expect(emoji.length).toBe((PROMO_URL_MAX - 1) * 2);
    expect(isPromoUrl(`/${emoji}`)).toBe(true);
    expect(isPromoUrl(`/${emoji}\u{1F600}`)).toBe(false);
  });
});

describe("an address that parses as another site's, whatever it looks like", () => {
  test("is never called internal", () => {
    for (const value of [
      "//example.com",
      "/\\/example.com",
      "/\t/example.com",
      "///example.com",
      "/\\example.com",
    ]) {
      expect(promoUrlKind(value)).not.toBe("internal");
    }
  });
});

describe("a full address of this site's own pages", () => {
  const original = process.env.NEXT_PUBLIC_APP_URL;
  afterEach(() => {
    if (original === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = original;
  });

  describe("with the site's address set (www or not)", () => {
    for (const site of [
      "https://essentia.example",
      "https://www.essentia.example",
      "https://essentia.example/",
    ]) {
      describe(site, () => {
        beforeEach(() => {
          process.env.NEXT_PUBLIC_APP_URL = site;
        });

        test.each([
          "https://essentia.example/es/bienestar",
          "https://www.essentia.example/es/bienestar",
          "https://ESSENTIA.example/es/bienestar",
        ])("%s is internal: the site's own page, written in full", (url) => {
          expect(promoUrlKind(url)).toBe("internal");
          expect(promoInternalPath(url)).toBe("/es/bienestar");
        });

        test("its path, query and fragment are all kept; the bare host is the home page", () => {
          expect(
            promoInternalPath("https://essentia.example/wellness?x=1#top"),
          ).toBe("/wellness?x=1#top");
          expect(promoInternalPath("https://essentia.example")).toBe("/");
          expect(promoInternalPath("https://essentia.example/#a")).toBe("/#a");
        });

        test("another host is external, and so is a lookalike of ours", () => {
          for (const url of [
            "https://example.com/es/bienestar",
            "https://essentia.example.evil.com/x",
            "https://notessentia.example/x",
            "https://wwwessentia.example/x",
            "https://essentia.example:8443/x",
          ]) {
            expect(promoUrlKind(url)).toBe("external");
            expect(promoInternalPath(url)).toBeNull();
          }
        });

        test("what is refused stays refused, own host or not", () => {
          for (const url of [
            "http://essentia.example/x",
            "https://user:pass@essentia.example/x",
            "https://essentia.example@evil.com/x",
            "https://essentia.example/a b",
          ]) {
            expect(promoUrlKind(url)).toBeNull();
            expect(isPromoUrl(url)).toBe(false);
          }
        });

        test("the paths of this site are the paths they were", () => {
          expect(promoUrlKind("/es/reserva")).toBe("internal");
          expect(promoInternalPath("/es/reserva?x=1#a")).toBe(
            "/es/reserva?x=1#a",
          );
        });
      });
    }
  });

  describe("with the site's address unset or unreadable", () => {
    for (const site of [undefined, "", "not a url", "essentia.example"]) {
      test(`${JSON.stringify(site)}: every https address is another site's`, () => {
        if (site === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
        else process.env.NEXT_PUBLIC_APP_URL = site;
        for (const url of [
          "https://essentia.example/es/bienestar",
          "https://www.essentia.example/",
          "https://example.com",
        ]) {
          expect(promoUrlKind(url)).toBe("external");
          expect(promoInternalPath(url)).toBeNull();
        }
        // paths still are the site's
        expect(promoUrlKind("/es/reserva")).toBe("internal");
      });
    }
  });

  test("what isPromoUrl accepts does not depend on the site's address", () => {
    const urls = [
      "",
      "/es/reserva",
      "https://essentia.example/x",
      "https://example.com",
      "http://example.com",
      "javascript:x",
    ];
    const answers = () => urls.map((u) => isPromoUrl(u));
    delete process.env.NEXT_PUBLIC_APP_URL;
    const without = answers();
    process.env.NEXT_PUBLIC_APP_URL = "https://essentia.example";
    expect(answers()).toEqual(without);
  });
});
