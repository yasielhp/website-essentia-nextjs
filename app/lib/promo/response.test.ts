import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  isMeaningfulDiscount,
  parsePromoReply,
  PROMO_MAX_DELAY_MS,
  PROMO_TEXT_SANITY_CAP,
} from "./response";
import { PROMO_LIMITS } from "./schema";

/**
 * What the browser makes of the route's answer. It trusts nothing: a CDN may
 * hold the answer of an older deploy, so whatever is not exactly one of the
 * two shapes is "show nothing".
 */

const GOOD = {
  show: true,
  version: "9cf0b4a2d78a419c",
  delayMs: 5000,
  kind: "button",
  code: "BIENVENIDA10",
  discount: { type: "percent", value: 10 },
  href: null,
  text: {
    topLine: "",
    eyebrow: "Bienvenida",
    title: "10 % en tu primera sesión",
    body: "Reserva online.",
    button: "Reservar",
    fineprint: "",
  },
} as const;

/** A capture window's reply: its discount, never its code, no address. */
const CAPTURE = {
  show: true,
  version: "5b1f0d3c8a2e47d9",
  delayMs: 5000,
  kind: "capture",
  code: null,
  discount: { type: "percent", value: 10 },
  href: null,
  text: {
    topLine: "Bienvenida a Essentia",
    eyebrow: "TU PRIMER MOMENTO DE BIENESTAR",
    title: "−10 % en tu primera experiencia",
    body: "Suscríbete a nuestras novedades.",
    button: "ACTIVA TU 10 %",
    fineprint: "Válido en sesiones individuales. No aplicable a bonos.",
  },
} as const;

const off = { show: false } as const;

describe("the reply the browser accepts", () => {
  test("a full reply is read as it is", () => {
    expect(parsePromoReply(GOOD)).toEqual(GOOD);
  });

  test("a reply with no coupon is both null, and is read", () => {
    const plain = { ...GOOD, code: null, discount: null };
    expect(parsePromoReply(plain)).toEqual(plain);
  });

  test("a fixed discount is in cents and is read as given", () => {
    const fixed = {
      ...GOOD,
      discount: { type: "fixed", value: 700 },
    } as const;
    expect(parsePromoReply(fixed)).toEqual(fixed);
  });

  test("{ show: false } and anything that is not an object read as nothing", () => {
    expect(parsePromoReply(off)).toEqual(off);
    for (const value of [null, undefined, "x", 3, [], [GOOD], true]) {
      expect(parsePromoReply(value)).toEqual(off);
    }
    expect(parsePromoReply({ show: "true" })).toEqual(off);
    expect(parsePromoReply({ ...GOOD, show: 1 })).toEqual(off);
  });

  test("a key more or less than the shape has is nothing (an older or tampered answer)", () => {
    expect(parsePromoReply({ ...GOOD, couponName: "VIP list" })).toEqual(off);
    expect(
      parsePromoReply({ ...GOOD, text: { ...GOOD.text, extra: "x" } }),
    ).toEqual(off);
    expect(
      parsePromoReply({
        ...GOOD,
        discount: { ...GOOD.discount, usesLeft: 3 },
      }),
    ).toEqual(off);
    const { delayMs: _delayMs, ...missing } = GOOD;
    void _delayMs;
    expect(parsePromoReply(missing)).toEqual(off);
  });

  test("the version is the hash's shape and nothing else", () => {
    for (const version of [
      "",
      "2026-12-10T12:00:00.123Z",
      "9CF0B4A2D78A419C",
      "9cf0b4a2d78a419",
      "9cf0b4a2d78a419cc",
      5,
      null,
    ]) {
      expect(parsePromoReply({ ...GOOD, version })).toEqual(off);
    }
  });

  test("the delay is a whole number of milliseconds from 0 to a minute", () => {
    expect(parsePromoReply({ ...GOOD, delayMs: 0 })).toMatchObject({
      show: true,
    });
    expect(
      parsePromoReply({ ...GOOD, delayMs: PROMO_MAX_DELAY_MS }),
    ).toMatchObject({ show: true });
    for (const delayMs of [
      -1,
      1.5,
      PROMO_MAX_DELAY_MS + 1,
      NaN,
      "5000",
      null,
    ]) {
      expect(parsePromoReply({ ...GOOD, delayMs })).toEqual(off);
    }
  });

  test("a code that is not a code, or in lower case, or without its discount, is nothing", () => {
    expect(parsePromoReply({ ...GOOD, code: "bienvenida10" })).toEqual(off);
    expect(parsePromoReply({ ...GOOD, code: "<b>" })).toEqual(off);
    expect(parsePromoReply({ ...GOOD, code: 7 })).toEqual(off);
    expect(parsePromoReply({ ...GOOD, discount: null })).toEqual(off);
    expect(parsePromoReply({ ...GOOD, code: null })).toEqual(off);
  });

  test("a discount that cannot be told is nothing", () => {
    for (const discount of [
      { type: "percent", value: 0 },
      { type: "percent", value: 100 },
      { type: "percent", value: 12.5 },
      { type: "fixed", value: -5 },
      { type: "fixed", value: 0 },
      { type: "fixed", value: Number.MAX_SAFE_INTEGER + 2 },
      { type: "bogo", value: 10 },
      { type: "percent", value: "10" },
      "10%",
    ]) {
      expect(parsePromoReply({ ...GOOD, discount })).toEqual(off);
    }
  });

  test("the text needs a title and a button, and every word a string within the sanity cap", () => {
    const text = (over: Record<string, unknown>) => ({ ...GOOD.text, ...over });
    expect(parsePromoReply({ ...GOOD, text: text({ title: "  " }) })).toEqual(
      off,
    );
    expect(parsePromoReply({ ...GOOD, text: text({ button: "" }) })).toEqual(
      off,
    );
    expect(parsePromoReply({ ...GOOD, text: text({ body: 4 }) })).toEqual(off);
    expect(
      parsePromoReply({
        ...GOOD,
        text: text({ body: "x".repeat(PROMO_TEXT_SANITY_CAP + 1) }),
      }),
    ).toEqual(off);
    // The eyebrow and the body may be empty.
    expect(
      parsePromoReply({ ...GOOD, text: text({ eyebrow: "", body: "" }) }),
    ).toMatchObject({ show: true });
  });

  test("lengths are counted in code points, as the setting's schema counts them: text of emoji at its caps is read", () => {
    const emoji = (count: number) => "😀".repeat(count);
    // The most the setting allows of each word, in emoji (2 UTF-16 units
    // each): a body of 400 is 800 units, over the cap if units were counted.
    const atTheCaps = {
      topLine: emoji(PROMO_LIMITS.topLine),
      eyebrow: emoji(PROMO_LIMITS.eyebrow),
      title: emoji(PROMO_LIMITS.title),
      body: emoji(PROMO_LIMITS.body),
      button: emoji(PROMO_LIMITS.button),
      fineprint: emoji(PROMO_LIMITS.fineprint),
    };
    expect(emoji(PROMO_LIMITS.body).length).toBeGreaterThan(
      PROMO_TEXT_SANITY_CAP,
    );
    expect(parsePromoReply({ ...GOOD, text: atTheCaps })).toEqual({
      ...GOOD,
      text: atTheCaps,
    });
    // And the cap itself is still a cap, in code points.
    expect(
      parsePromoReply({
        ...GOOD,
        text: { ...GOOD.text, body: emoji(PROMO_TEXT_SANITY_CAP) },
      }),
    ).toMatchObject({ show: true });
    expect(
      parsePromoReply({
        ...GOOD,
        text: { ...GOOD.text, body: emoji(PROMO_TEXT_SANITY_CAP + 1) },
      }),
    ).toEqual(off);
  });

  test("the sanity cap is not below what the setting itself allows", () => {
    expect(PROMO_TEXT_SANITY_CAP).toBeGreaterThanOrEqual(
      Math.max(
        PROMO_LIMITS.topLine,
        PROMO_LIMITS.eyebrow,
        PROMO_LIMITS.title,
        PROMO_LIMITS.body,
        PROMO_LIMITS.button,
        PROMO_LIMITS.fineprint,
      ),
    );
    expect(PROMO_MAX_DELAY_MS).toBe(PROMO_LIMITS.delaySeconds * 1000);
  });

  test("a hostile text stays text: it comes back as it was typed, never changed", () => {
    const hostile = { ...GOOD.text, title: '<img src=x onerror="alert(1)">' };
    const read = parsePromoReply({ ...GOOD, text: hostile });
    expect(read).toMatchObject({ show: true, text: hostile });
  });
});

describe("the address the button leads to", () => {
  test("none is null, and is read as null", () => {
    expect(parsePromoReply(GOOD)).toMatchObject({ show: true, href: null });
  });

  test.each([
    "/es/reserva",
    "/booking?cupon=BIENVENIDA10",
    "/wellness?x=1#top",
    "https://example.com",
    "https://example.com/path?x=1#frag",
  ])("%s is read as it came, never changed", (href) => {
    expect(parsePromoReply({ ...GOOD, href })).toEqual({ ...GOOD, href });
  });

  test("the key is part of the shape: a reply without it is an older deploy's, and shows nothing", () => {
    const { href: _href, ...older } = GOOD;
    void _href;
    expect(parsePromoReply(older)).toEqual(off);
    expect(parsePromoReply({ ...GOOD, href: undefined })).toEqual(off);
  });

  test.each([
    ["plain http", "http://example.com"],
    ["a script", "javascript:alert(1)"],
    ["data", "data:text/html,<script>alert(1)</script>"],
    ["a mail link", "mailto:hola@example.com"],
    ["another site's address without its scheme", "//example.com"],
    ["a slash and a backslash", "/\\example.com"],
    ["a bare host", "example.com"],
    ["credentials", "https://user:pass@example.com"],
    ["a space", "/a b"],
    ["a tab", "/a\tb"],
    ["a quote", '/a"b'],
    ["an apostrophe", "/a'b"],
    ["an angle bracket", "/a<b"],
    ["the empty string (there is one way to say none: null)", ""],
    ["a number", 5],
    ["an object", { href: "/a" }],
    ["a list", ["/a"]],
    ["true", true],
    ["a path past the cap", `/${"a".repeat(500)}`],
  ])(
    "an address that is %s is a damaged answer: no window, and no link",
    (_why, href) => {
      expect(parsePromoReply({ ...GOOD, href })).toEqual(off);
    },
  );

  test("a hostile address never comes back as a window, whatever else in the reply is right", () => {
    for (const href of [
      "javascript:alert(1)",
      "//evil.example",
      "http://x.test",
    ]) {
      expect(
        parsePromoReply({ ...GOOD, href, code: null, discount: null }),
      ).toEqual(off);
    }
  });
});

describe("what is a discount worth telling", () => {
  test("a percent of 1 to 99, or a positive whole number of cents", () => {
    expect(isMeaningfulDiscount("percent", 1)).toBe(true);
    expect(isMeaningfulDiscount("percent", 99)).toBe(true);
    expect(isMeaningfulDiscount("percent", 100)).toBe(false);
    expect(isMeaningfulDiscount("percent", 0)).toBe(false);
    expect(isMeaningfulDiscount("fixed", 1)).toBe(true);
    expect(isMeaningfulDiscount("fixed", 25_000)).toBe(true);
    expect(isMeaningfulDiscount("fixed", 0.5)).toBe(false);
    expect(isMeaningfulDiscount("fixed", NaN)).toBe(false);
    expect(isMeaningfulDiscount("fixed", Infinity)).toBe(false);
    expect(isMeaningfulDiscount("other", 10)).toBe(false);
    expect(isMeaningfulDiscount(undefined, 10)).toBe(false);
  });
});

describe("this module is safe for the browser", () => {
  test("it imports nothing but the pure rule of a code: no database, no schema library, no server module", () => {
    const source = readFileSync(join(import.meta.dir, "response.ts"), "utf8");
    const imports = [...source.matchAll(/^import .* from "(.*)";$/gm)].map(
      (m) => m[1],
    );
    // The rule of a code, and the rule of an address (which imports nothing).
    expect(imports).toEqual(["@/lib/coupons/rules", "./url"]);
  });
});

describe("a capture window's reply: the code never travels in it", () => {
  test("is read as it is: the discount for the floating button, no code, no address", () => {
    expect(parsePromoReply(CAPTURE)).toEqual(CAPTURE);
  });

  test("a reply that says capture and carries a code is damaged: nothing is shown, and the code is never handed to the page", () => {
    expect(parsePromoReply({ ...CAPTURE, code: "BIENVENIDA10" })).toEqual(off);
    expect(parsePromoReply({ ...CAPTURE, code: "" })).toEqual(off);
  });

  test("it must say its discount, and a meaningful one: the floating button names the figure", () => {
    expect(parsePromoReply({ ...CAPTURE, discount: null })).toEqual(off);
    expect(
      parsePromoReply({ ...CAPTURE, discount: { type: "percent", value: 0 } }),
    ).toEqual(off);
    expect(
      parsePromoReply({
        ...CAPTURE,
        discount: { type: "percent", value: 100 },
      }),
    ).toEqual(off);
  });

  test("it leads nowhere: an address on a capture reply is a damaged answer", () => {
    expect(parsePromoReply({ ...CAPTURE, href: "/es/reserva" })).toEqual(off);
    expect(
      parsePromoReply({ ...CAPTURE, href: "https://example.com" }),
    ).toEqual(off);
  });

  test("the kind is one of the two words, and part of the shape", () => {
    for (const kind of ["", "Capture", "email", null, 1, undefined]) {
      expect(parsePromoReply({ ...CAPTURE, kind })).toEqual(off);
      expect(parsePromoReply({ ...GOOD, kind })).toEqual(off);
    }
    const { kind: _kind, ...older } = GOOD;
    void _kind;
    expect(parsePromoReply(older)).toEqual(off);
  });

  test("the two new lines are part of the text's shape: an older reply (four words) is nothing", () => {
    const { topLine: _t, fineprint: _f, ...four } = GOOD.text;
    void _t;
    void _f;
    expect(parsePromoReply({ ...GOOD, text: four })).toEqual(off);
    expect(
      parsePromoReply({ ...CAPTURE, text: { ...CAPTURE.text, topLine: 4 } }),
    ).toEqual(off);
  });

  test("a button reply may carry the code, as it always did", () => {
    expect(parsePromoReply(GOOD)).toMatchObject({ code: "BIENVENIDA10" });
  });
});
