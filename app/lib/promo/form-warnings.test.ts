import { describe, expect, test } from "bun:test";
import es from "../../../messages/es/dashboard.json";
import en from "../../../messages/en/dashboard.json";
import { couponOptions } from "./coupon-options";
import { couponsKnownFrom } from "./coupons-known";
import { formFromSetting, type PromoFormState } from "./form-state";
import {
  markedIncomplete,
  warningsOf,
  type CouponsKnown,
} from "./form-warnings";
import { defaultPromoModal, type PromoModal } from "./schema";

/**
 * What the page says about the window as it is written (never an error: the
 * form saves all of it), and what the coupon picker offers. Both read the list
 * of coupons the page already holds, so they say it before any save.
 */

const NOW = new Date("2026-12-10T12:00:00.000Z");

const setting = (over: Partial<PromoModal> = {}): PromoModal => ({
  ...defaultPromoModal(),
  name: "Bienvenida",
  enabled: true,
  couponCode: "BIENVENIDA10",
  content: {
    es: { eyebrow: "", title: "Hola", body: "", button: "Reservar", url: "" },
    en: { eyebrow: "", title: "Hello", body: "", button: "Book", url: "" },
  },
  ...over,
});
const form = (over: Partial<PromoModal> = {}): PromoFormState =>
  formFromSetting(setting(over));

const coupon = (over: Record<string, unknown> = {}) => ({
  code: "BIENVENIDA10",
  active: true,
  startsAt: null,
  endsAt: null,
  usesLeft: null,
  discountType: "percent" as const,
  discountValue: 10,
  ...over,
});
const ready = (...coupons: ReturnType<typeof coupon>[]): CouponsKnown => ({
  status: "ready",
  coupons,
});

describe("the coupon it names", () => {
  test("one that works says nothing", () => {
    expect(warningsOf(form(), ready(coupon()), NOW)).toEqual([]);
  });

  test.each([
    ["inactive", { active: false }],
    ["not_started", { startsAt: "2027-01-01T00:00:00.000Z" }],
    ["expired", { endsAt: "2026-12-01T00:00:00.000Z" }],
    ["exhausted", { usesLeft: 0 }],
  ] as const)(
    "%s is a warning that names the coupon and why",
    (reason, over) => {
      expect(warningsOf(form(), ready(coupon(over)), NOW)).toEqual([
        { kind: "couponProblem", code: "BIENVENIDA10", reason },
      ]);
    },
  );

  test("one the list does not hold is unknown (renamed since, or never was)", () => {
    expect(warningsOf(form(), ready(coupon({ code: "OTRO" })), NOW)).toEqual([
      { kind: "couponUnknown", code: "BIENVENIDA10" },
    ]);
    expect(warningsOf(form(), ready(), NOW)).toEqual([
      { kind: "couponUnknown", code: "BIENVENIDA10" },
    ]);
  });

  test("a list still loading, or one that failed, says nothing against it: it is not known to be missing", () => {
    expect(warningsOf(form(), { status: "loading" }, NOW)).toEqual([]);
    expect(warningsOf(form(), { status: "failed" }, NOW)).toEqual([]);
  });

  test("the server's word at the last save counts when the list has nothing to say, and not otherwise", () => {
    expect(warningsOf(form(), ready(coupon()), NOW, "exhausted")).toEqual([
      { kind: "couponProblem", code: "BIENVENIDA10", reason: "exhausted" },
    ]);
    expect(warningsOf(form(), { status: "failed" }, NOW, "inactive")).toEqual([
      { kind: "couponProblem", code: "BIENVENIDA10", reason: "inactive" },
    ]);
    // The list's own reason wins over a stale word.
    expect(
      warningsOf(form(), ready(coupon({ active: false })), NOW, "exhausted"),
    ).toEqual([
      { kind: "couponProblem", code: "BIENVENIDA10", reason: "inactive" },
    ]);
  });

  test("it is said even while the window is off: prepared ahead, not forgotten", () => {
    expect(
      warningsOf(
        form({ enabled: false }),
        ready(coupon({ active: false })),
        NOW,
      ),
    ).toEqual([
      { kind: "couponProblem", code: "BIENVENIDA10", reason: "inactive" },
    ]);
  });

  test("no coupon is not a coupon problem", () => {
    expect(
      warningsOf(form({ couponCode: null, enabled: false }), ready(), NOW),
    ).toEqual([]);
  });
});

describe("the texts", () => {
  const withEnglish = (button: string): Partial<PromoModal> => ({
    content: {
      es: { eyebrow: "", title: "Hola", body: "", button: "Reservar", url: "" },
      en: { eyebrow: "", title: "Hello", body: "", button: button, url: "" },
    },
  });

  test("a language without a title or a button is said, when the other one can be shown", () => {
    expect(warningsOf(form(withEnglish("")), ready(coupon()), NOW)).toEqual([
      { kind: "languageIncomplete", locales: ["en"] },
    ]);
  });

  test("a title that only LOOKS written (zero-width spaces, a braille blank) is not a title: the language is flagged as the site would treat it", () => {
    const invisible = (title: string): Partial<PromoModal> => ({
      content: {
        es: {
          eyebrow: "",
          title: "Hola",
          body: "",
          button: "Reservar",
          url: "",
        },
        en: { eyebrow: "", title, body: "", button: "Book", url: "" },
      },
    });
    for (const title of [
      String.fromCodePoint(0x200b, 0x200b),
      String.fromCodePoint(0x2800),
      String.fromCodePoint(0x00ad),
    ]) {
      expect(warningsOf(form(invisible(title)), ready(coupon()), NOW)).toEqual([
        { kind: "languageIncomplete", locales: ["en"] },
      ]);
      expect(markedIncomplete(form(invisible(title)))).toEqual(["en"]);
    }
  });

  test("on with no language complete, nothing would show", () => {
    expect(
      warningsOf(
        form({ content: defaultPromoModal().content }),
        ready(coupon()),
        NOW,
      ),
    ).toEqual([{ kind: "nothingToShow" }]);
  });

  test("off and unwritten, nothing is said: nobody has started", () => {
    expect(
      warningsOf(
        form({
          enabled: false,
          couponCode: null,
          content: defaultPromoModal().content,
        }),
        ready(),
        NOW,
      ),
    ).toEqual([]);
  });
});

describe("with no coupon", () => {
  test("is not a warning, on or off: a window that only announces is how it is made, and the coupon section says what its button does", () => {
    expect(
      warningsOf(form({ couponCode: null }), ready(coupon()), NOW),
    ).toEqual([]);
    expect(
      warningsOf(form({ couponCode: null, enabled: false }), ready(), NOW),
    ).toEqual([]);
  });

  test("the warning that used to say it is gone from the words, in both languages", () => {
    for (const messages of [es, en]) {
      expect("noCoupon" in messages.settings.welcomeWindow.warnings).toBe(
        false,
      );
    }
  });
});

describe("the dates of a window that is on", () => {
  test("not started and ended are said", () => {
    expect(
      warningsOf(
        form({ startsAt: "2027-01-01T00:00:00.000Z" }),
        ready(coupon()),
        NOW,
      ),
    ).toEqual([{ kind: "notStarted" }]);
    expect(
      warningsOf(
        form({ endsAt: "2026-12-09T23:59:59.999Z" }),
        ready(coupon()),
        NOW,
      ),
    ).toEqual([{ kind: "ended" }]);
  });

  test("a window that is off says nothing of its dates", () => {
    expect(
      warningsOf(
        form({ enabled: false, endsAt: "2026-12-09T23:59:59.999Z" }),
        ready(coupon()),
        NOW,
      ),
    ).toEqual([]);
  });

  test("a form that cannot be sent has no dates to judge", () => {
    expect(
      warningsOf(
        { ...form(), delaySeconds: "x", endsOn: "2026-12-01" },
        ready(coupon()),
        NOW,
      ),
    ).toEqual([]);
  });
});

describe("the dot on a language", () => {
  const blank = defaultPromoModal().content;

  test("a page nobody has typed on marks nothing", () => {
    expect(markedIncomplete(form({ enabled: false, content: blank }))).toEqual(
      [],
    );
  });

  test("typing in one language marks the other, and itself while it is unfinished", () => {
    const state = form({
      enabled: false,
      content: {
        es: { ...blank.es, title: "Hola" },
        en: blank.en,
      },
    });
    expect(markedIncomplete(state)).toEqual(["es"]);
  });

  test("a complete language marks the one beside it that is not", () => {
    expect(
      markedIncomplete(
        form({
          enabled: false,
          content: {
            es: {
              eyebrow: "",
              title: "Hola",
              body: "",
              button: "Reservar",
              url: "",
            },
            en: blank.en,
          },
        }),
      ),
    ).toEqual(["en"]);
  });

  test("a window that is on marks every language that cannot be shown", () => {
    expect(markedIncomplete(form({ content: blank }))).toEqual(["es", "en"]);
  });

  test("two complete languages mark nothing", () => {
    expect(markedIncomplete(form())).toEqual([]);
  });
});

describe("the coupon picker", () => {
  test("offers every coupon with what it takes off and whether it would work", () => {
    expect(
      couponOptions(
        ready(
          coupon(),
          coupon({
            code: "FIJO",
            discountType: "fixed",
            discountValue: 700,
            active: false,
          }),
        ),
        "",
        NOW,
      ),
    ).toEqual([
      {
        code: "BIENVENIDA10",
        discount: { kind: "percent", value: 10 },
        warning: null,
        listed: true,
      },
      {
        code: "FIJO",
        discount: { kind: "fixed", cents: 700 },
        warning: "inactive",
        listed: true,
      },
    ]);
  });

  test("ALWAYS offers the code the form holds, even when the list has not loaded or failed: the select never shows 'no coupon' over a saved one", () => {
    for (const known of [
      { status: "loading" },
      { status: "failed" },
    ] as CouponsKnown[]) {
      expect(couponOptions(known, "BIENVENIDA10", NOW)).toEqual([
        { code: "BIENVENIDA10", discount: null, warning: null, listed: false },
      ]);
    }
  });

  test("and one the list does not hold, as unlisted", () => {
    expect(
      couponOptions(ready(coupon({ code: "OTRO" })), "bienvenida10", NOW).map(
        (o) => [o.code, o.listed],
      ),
    ).toEqual([
      ["OTRO", true],
      ["BIENVENIDA10", false],
    ]);
  });

  test("a code the list holds is not offered twice", () => {
    expect(couponOptions(ready(coupon()), "BIENVENIDA10", NOW)).toHaveLength(1);
  });

  test("no coupon adds nothing", () => {
    expect(couponOptions({ status: "failed" }, "  ", NOW)).toEqual([]);
  });
});

describe("what the page knows of the coupons after asking", () => {
  test("the list is the list", () => {
    const reply = {
      ok: true as const,
      coupons: [coupon()] as never,
    };
    expect(couponsKnownFrom(reply)).toEqual({
      status: "ready",
      coupons: reply.coupons,
    });
  });

  test("a failed read is a failure, never an empty list (which would make every code unknown)", () => {
    for (const error of [
      "forbidden",
      "failed",
      "timeout",
      "too_large",
    ] as const) {
      expect(couponsKnownFrom({ ok: false, error })).toEqual({
        status: "failed",
      });
    }
  });
});
