import { describe, expect, test } from "bun:test";
import { defaultPromoModal, type PromoModal } from "./schema";
import { hash64, promoVersionOf } from "./version";

/**
 * The version a visitor's "closed" is stored under: a hash of what the window
 * SAYS in her language. It must move when the words, the code or the discount
 * move, and stand still for every change a visitor cannot see.
 */

const promo = (over: Partial<PromoModal> = {}): PromoModal => ({
  ...defaultPromoModal(),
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
    const first = promoVersionOf(promo(), "es", TEN);
    expect(first).toMatch(/^[0-9a-f]{16}$/);
    expect(promoVersionOf(promo(), "es", TEN)).toBe(first);
    expect(promoVersionOf(structuredClone(promo()), "es", { ...TEN })).toBe(
      first,
    );
  });

  test("is pinned: changing the algorithm shows the window again to everybody who closed it", () => {
    expect(hash64("")).toMatch(/^[0-9a-f]{16}$/);
    expect(promoVersionOf(promo(), "es", TEN)).toBe(PINNED_ES);
    expect(promoVersionOf(promo(), "en", TEN)).toBe(PINNED_EN);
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
    expect(promoVersionOf(edited, "es", TEN)).not.toBe(
      promoVersionOf(base, "es", TEN),
    );
  });

  test("the address is in it, and a different one is a different window: whoever closed the old one is shown the new", () => {
    const withUrl = (url: string) => {
      const base = promo();
      return promo({
        content: { ...base.content, es: { ...base.content.es, url } },
      });
    };
    const none = promoVersionOf(withUrl(""), "es", TEN);
    const a = promoVersionOf(withUrl("/es/reserva"), "es", TEN);
    const b = promoVersionOf(withUrl("/es/reserva?x=1"), "es", TEN);
    const c = promoVersionOf(withUrl("https://example.com/"), "es", TEN);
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
    expect(promoVersionOf(englishWithUrl, "es", TEN)).toBe(
      promoVersionOf(base, "es", TEN),
    );
    expect(promoVersionOf(englishWithUrl, "en", TEN)).not.toBe(
      promoVersionOf(base, "en", TEN),
    );
  });

  test("a snapshot kept by an older build, with no address at all, hashes as the window with none", () => {
    const base = promo();
    const old = structuredClone(base) as unknown as {
      content: { es: Record<string, unknown> };
    };
    delete old.content.es.url;
    expect(promoVersionOf(old as unknown as PromoModal, "es", TEN)).toBe(
      promoVersionOf(base, "es", TEN),
    );
  });

  test("changes when the code, or the type or the value of the discount, changes", () => {
    const base = promoVersionOf(promo(), "es", TEN);
    expect(
      promoVersionOf(promo({ couponCode: "OTROCODIGO" }), "es", TEN),
    ).not.toBe(base);
    expect(
      promoVersionOf(promo(), "es", { type: "percent", value: 15 }),
    ).not.toBe(base);
    expect(
      promoVersionOf(promo(), "es", { type: "fixed", value: 10 }),
    ).not.toBe(base);
    // And a window with no coupon at all is another window than one with a coupon.
    expect(promoVersionOf(promo({ couponCode: null }), "es", null)).not.toBe(
      base,
    );
  });

  test("does NOT change with the switch, the delay or the dates: nothing the visitor sees moved", () => {
    const base = promoVersionOf(promo(), "es", TEN);
    expect(promoVersionOf(promo({ enabled: false }), "es", TEN)).toBe(base);
    expect(promoVersionOf(promo({ delaySeconds: 40 }), "es", TEN)).toBe(base);
    expect(
      promoVersionOf(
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
    expect(promoVersionOf(englishEdited, "es", TEN)).toBe(
      promoVersionOf(base, "es", TEN),
    );
    expect(promoVersionOf(englishEdited, "en", TEN)).not.toBe(
      promoVersionOf(base, "en", TEN),
    );
    expect(promoVersionOf(base, "es", TEN)).not.toBe(
      promoVersionOf(base, "en", TEN),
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
    const versions = [a, b, c].map((w) => promoVersionOf(w, "es", TEN));
    expect(new Set(versions).size).toBe(3);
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
// earlier hash would show it once more. Nothing was deployed with it.
const PINNED_ES = "21e68dbae03e45cc";
const PINNED_EN = "13b156e3503e6bda";
