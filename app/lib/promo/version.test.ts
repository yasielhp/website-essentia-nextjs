import { describe, expect, test } from "bun:test";
import { defaultPromoModal, type PromoModal } from "./schema";
import { hash64, promoVersionOf } from "./version";

/**
 * The version a visitor's "closed" is stored under: a hash of WHICH window it
 * is and what it SAYS in her language. It must move with the window, the
 * words, the code or the discount, and stand still for every change a visitor
 * cannot see.
 */

/** The window's row id (`promo_windows.id`). */
const ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ID = "22222222-2222-4222-8222-222222222222";

const promo = (over: Partial<PromoModal> = {}): PromoModal => ({
  ...defaultPromoModal(),
  name: "Bienvenida · diciembre",
  enabled: true,
  couponCode: "BIENVENIDA10",
  delaySeconds: 5,
  startsAt: "2026-12-01T00:00:00.000Z",
  endsAt: "2026-12-31T23:59:59.999Z",
  content: {
    es: {
      eyebrow: "Bienvenida",
      title: "10 % en tu primera sesión",
      body: "Reserva online y se descuenta al pagar.",
      button: "Reservar",
      url: "",
    },
    en: {
      eyebrow: "Welcome",
      title: "10% off your first session",
      body: "Book online and it comes off when you pay.",
      button: "Book",
      url: "",
    },
  },
  ...over,
});

const TEN = { type: "percent", value: 10 } as const;

describe("the version of what a visitor is shown", () => {
  test("is 16 hex digits, and the same for the same visible content, run after run", () => {
    const first = promoVersionOf(ID, promo(), "es", TEN);
    expect(first).toMatch(/^[0-9a-f]{16}$/);
    expect(promoVersionOf(ID, promo(), "es", TEN)).toBe(first);
    expect(promoVersionOf(ID, structuredClone(promo()), "es", { ...TEN })).toBe(
      first,
    );
  });

  test("another window is another version, even saying exactly the same: whoever closed December's is shown January's", () => {
    const december = promoVersionOf(ID, promo(), "es", TEN);
    const january = promoVersionOf(OTHER_ID, promo(), "es", TEN);
    expect(january).toMatch(/^[0-9a-f]{16}$/);
    expect(january).not.toBe(december);
    // Both languages, with or without a coupon.
    expect(promoVersionOf(OTHER_ID, promo(), "en", TEN)).not.toBe(
      promoVersionOf(ID, promo(), "en", TEN),
    );
    const plain = promo({ couponCode: null });
    expect(promoVersionOf(OTHER_ID, plain, "es", null)).not.toBe(
      promoVersionOf(ID, plain, "es", null),
    );
  });

  test("the same window saying the same is the same version, whatever its name (the team's, never shown)", () => {
    expect(promoVersionOf(ID, promo({ name: "Otro nombre" }), "es", TEN)).toBe(
      promoVersionOf(ID, promo(), "es", TEN),
    );
  });

  test("the id cannot be taken for a text: an id and a title never spell another window's input", () => {
    const base = promo();
    const a = promoVersionOf(
      "a",
      promo({
        content: { ...base.content, es: { ...base.content.es, eyebrow: "b" } },
      }),
      "es",
      TEN,
    );
    const b = promoVersionOf(
      "ab",
      promo({
        content: { ...base.content, es: { ...base.content.es, eyebrow: "" } },
      }),
      "es",
      TEN,
    );
    expect(a).not.toBe(b);
  });

  test("is pinned: changing the algorithm shows the window again to everybody who closed it", () => {
    expect(hash64("")).toMatch(/^[0-9a-f]{16}$/);
    expect(promoVersionOf(ID, promo(), "es", TEN)).toBe(PINNED_ES);
    expect(promoVersionOf(ID, promo(), "en", TEN)).toBe(PINNED_EN);
  });

  test.each([
    ["the eyebrow", { eyebrow: "Otra" }],
    ["the title", { title: "20 % en tu primera sesión" }],
    ["the body", { body: "Otro texto." }],
    ["the button", { button: "Reserva ya" }],
    ["the button's address", { url: "/es/reserva" }],
    ["the button's address, to another site", { url: "https://example.com/x" }],
  ] as const)("changes when %s changes", (_what, edit) => {
    const base = promo();
    const edited = promo({
      content: { ...base.content, es: { ...base.content.es, ...edit } },
    });
    expect(promoVersionOf(ID, edited, "es", TEN)).not.toBe(
      promoVersionOf(ID, base, "es", TEN),
    );
  });

  test("the address is in it, and a different one is a different window: whoever closed the old one is shown the new", () => {
    const withUrl = (url: string) => {
      const base = promo();
      return promo({
        content: { ...base.content, es: { ...base.content.es, url } },
      });
    };
    const none = promoVersionOf(ID, withUrl(""), "es", TEN);
    const a = promoVersionOf(ID, withUrl("/es/reserva"), "es", TEN);
    const b = promoVersionOf(ID, withUrl("/es/reserva?x=1"), "es", TEN);
    const c = promoVersionOf(ID, withUrl("https://example.com/"), "es", TEN);
    expect(new Set([none, a, b, c]).size).toBe(4);
  });

  test("the other language's address does not move it", () => {
    const base = promo();
    const englishWithUrl = promo({
      content: {
        ...base.content,
        en: { ...base.content.en, url: "https://example.com/" },
      },
    });
    expect(promoVersionOf(ID, englishWithUrl, "es", TEN)).toBe(
      promoVersionOf(ID, base, "es", TEN),
    );
    expect(promoVersionOf(ID, englishWithUrl, "en", TEN)).not.toBe(
      promoVersionOf(ID, base, "en", TEN),
    );
  });

  test("a snapshot kept by an older build, with no address at all, hashes as the window with none", () => {
    const base = promo();
    const old = structuredClone(base) as unknown as {
      content: { es: Record<string, unknown> };
    };
    delete old.content.es.url;
    expect(promoVersionOf(ID, old as unknown as PromoModal, "es", TEN)).toBe(
      promoVersionOf(ID, base, "es", TEN),
    );
  });

  test("changes when the code, or the type or the value of the discount, changes", () => {
    const base = promoVersionOf(ID, promo(), "es", TEN);
    expect(
      promoVersionOf(ID, promo({ couponCode: "OTROCODIGO" }), "es", TEN),
    ).not.toBe(base);
    expect(
      promoVersionOf(ID, promo(), "es", { type: "percent", value: 15 }),
    ).not.toBe(base);
    expect(
      promoVersionOf(ID, promo(), "es", { type: "fixed", value: 10 }),
    ).not.toBe(base);
    // And a window with no coupon at all is another window than one with a coupon.
    expect(
      promoVersionOf(ID, promo({ couponCode: null }), "es", null),
    ).not.toBe(base);
  });

  test("does NOT change with the switch, the delay or the dates: nothing the visitor sees moved", () => {
    const base = promoVersionOf(ID, promo(), "es", TEN);
    expect(promoVersionOf(ID, promo({ enabled: false }), "es", TEN)).toBe(base);
    expect(promoVersionOf(ID, promo({ delaySeconds: 40 }), "es", TEN)).toBe(
      base,
    );
    expect(
      promoVersionOf(
        ID,
        promo({ startsAt: null, endsAt: "2027-02-01T00:00:00.000Z" }),
        "es",
        TEN,
      ),
    ).toBe(base);
  });

  test("does not change with the OTHER language's text, and tells the languages apart when they differ", () => {
    const base = promo();
    const englishEdited = promo({
      content: { ...base.content, en: { ...base.content.en, title: "New" } },
    });
    expect(promoVersionOf(ID, englishEdited, "es", TEN)).toBe(
      promoVersionOf(ID, base, "es", TEN),
    );
    expect(promoVersionOf(ID, englishEdited, "en", TEN)).not.toBe(
      promoVersionOf(ID, base, "en", TEN),
    );
    expect(promoVersionOf(ID, base, "es", TEN)).not.toBe(
      promoVersionOf(ID, base, "en", TEN),
    );
  });

  test("two different windows never spell the same input (a text cannot be taken for the edge of another)", () => {
    const base = promo();
    const a = promo({
      content: {
        ...base.content,
        es: { eyebrow: "a", title: "b", body: "", button: "c", url: "" },
      },
    });
    const b = promo({
      content: {
        ...base.content,
        es: { eyebrow: "", title: "a", body: "b", button: "c", url: "" },
      },
    });
    const c = promo({
      content: {
        ...base.content,
        es: { eyebrow: 'a","b', title: "", body: "", button: "c", url: "" },
      },
    });
    const versions = [a, b, c].map((w) => promoVersionOf(ID, w, "es", TEN));
    expect(new Set(versions).size).toBe(3);
  });

  describe("a capture window (its code goes by e-mail only)", () => {
    const capture = (couponCode: string): PromoModal => {
      const base = promo({ couponCode });
      return {
        ...base,
        content: {
          kind: "capture",
          es: {
            ...base.content.es,
            topLine: "Bienvenida a Essentia",
            fineprint: "No aplicable a bonos.",
          },
          en: {
            ...base.content.en,
            topLine: "Welcome to Essentia",
            fineprint: "Not applicable to vouchers.",
          },
        },
      };
    };

    test("leaves its code out: two capture windows that differ only by code have the same version, in both languages", () => {
      for (const locale of ["es", "en"] as const) {
        expect(promoVersionOf(ID, capture("BIENVENIDA10"), locale, TEN)).toBe(
          promoVersionOf(ID, capture("OTROCODIGO"), locale, TEN),
        );
      }
    });

    test("the code cannot be confirmed from it: the version is what the window says with NO code at all", () => {
      const withCode = capture("BIENVENIDA10");
      const withoutCode = { ...withCode, couponCode: null };
      expect(promoVersionOf(ID, withCode, "es", TEN)).toBe(
        promoVersionOf(ID, withoutCode, "es", TEN),
      );
    });

    test("still moves with its discount, its lines and its id", () => {
      const base = promoVersionOf(ID, capture("BIENVENIDA10"), "es", TEN);
      expect(
        promoVersionOf(ID, capture("BIENVENIDA10"), "es", {
          type: "percent",
          value: 15,
        }),
      ).not.toBe(base);
      expect(
        promoVersionOf(OTHER_ID, capture("BIENVENIDA10"), "es", TEN),
      ).not.toBe(base);
      const edited = capture("BIENVENIDA10");
      edited.content.es.fineprint = "Otra letra pequeña.";
      expect(promoVersionOf(ID, edited, "es", TEN)).not.toBe(base);
    });

    test("a button window still hashes its code, exactly as before (the pinned versions above stand)", () => {
      expect(
        promoVersionOf(ID, promo({ couponCode: "OTROCODIGO" }), "es", TEN),
      ).not.toBe(promoVersionOf(ID, promo(), "es", TEN));
      expect(promoVersionOf(ID, promo(), "es", TEN)).toBe(PINNED_ES);
      expect(promoVersionOf(ID, promo(), "en", TEN)).toBe(PINNED_EN);
    });
  });

  test("spreads small edits over the whole hash (a one-letter change is not a one-digit change)", () => {
    const a = hash64("Reserva tu primera sesión");
    const b = hash64("Reserva tu primera sesiónx");
    let differing = 0;
    for (let i = 0; i < 16; i++) if (a[i] !== b[i]) differing++;
    expect(differing).toBeGreaterThan(8);
  });
});

// Computed once from the fixture above; see "is pinned". Updated ON PURPOSE when
// the button's address went into the hash (it was "9cf0b4a2d78a419c" and
// "c46290593d980903" before): a stored dismissal of any window deployed with the
// earlier hash would show it once more. Nothing was deployed with it. Updated ON
// PURPOSE again when the window's id went into it (it was "21e68dbae03e45cc" and
// "13b156e3503e6bda"): the window of `app_settings`, copied into the table, is
// shown once more to whoever had closed it.
const PINNED_ES = "74e8e25a5bb3919f";
const PINNED_EN = "f134a292b9804aac";
