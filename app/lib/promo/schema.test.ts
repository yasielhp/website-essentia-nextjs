import { describe, expect, test } from "bun:test";
import {
  defaultPromoModal,
  fieldOf,
  incompletePromoLocales,
  isPlainText,
  isPromoTextComplete,
  parsePromoModal,
  promoModalSchema,
  PROMO_LIMITS,
  type PromoModalInput,
} from "./schema";

/**
 * What the promotional window may hold: plain text only (refused, never
 * stripped), a cap on each text, a coupon code in capitals, a bounded wait,
 * dates that say what they mean, no key the form does not have. And that the
 * setting of a page nobody has saved is a value this very schema accepts.
 */

const text = (over: Partial<PromoModalInput["content"]["es"]> = {}) => ({
  eyebrow: "Bienvenida",
  title: "10 % en tu primera sesión",
  body: "Reserva online y se descuenta al pagar.",
  button: "Reservar",
  ...over,
});

const input = (over: Partial<PromoModalInput> = {}): PromoModalInput => ({
  enabled: true,
  couponCode: "BIENVENIDA10",
  delaySeconds: 5,
  startsAt: null,
  endsAt: null,
  content: { es: text(), en: text({ title: "10 % off your first session" }) },
  ...over,
});

const refusedAt = (value: unknown) => {
  const parsed = promoModalSchema.safeParse(value);
  expect(parsed.success).toBe(false);
  return parsed.success ? undefined : fieldOf(parsed.error);
};

describe("a window that is written", () => {
  test("is accepted and handed back as it is, trimmed", () => {
    const parsed = promoModalSchema.safeParse(
      input({ content: { es: text({ title: "  Hola  " }), en: text() } }),
    );
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.content.es.title).toBe("Hola");
  });

  test("the coupon code is normalized to capitals, as the coupons' own rules read it", () => {
    const parsed = promoModalSchema.safeParse(
      input({ couponCode: "  bienvenida10 " }),
    );
    expect(parsed.success && parsed.data.couponCode).toBe("BIENVENIDA10");
  });

  test("no coupon is null, and an empty string is not a code", () => {
    expect(
      promoModalSchema.safeParse(input({ couponCode: null })).success,
    ).toBe(true);
    expect(refusedAt(input({ couponCode: "" }))).toBe("couponCode");
    expect(refusedAt(input({ couponCode: "no valido" }))).toBe("couponCode");
    expect(refusedAt(input({ couponCode: "ab" }))).toBe("couponCode");
  });
});

describe("plain text only: refused, never stripped", () => {
  for (const [name, bad] of [
    ["an angle bracket", "Hola <b>"],
    ["a closing bracket", "a > b"],
    ["a script", "<script>alert(1)</script>"],
    ["a line break", "uno\ndos"],
    ["a carriage return", "uno\rdos"],
    ["a tab", "uno\tdos"],
    ["a NUL", "uno\u0000dos"],
    ["an escape", "uno\u001bdos"],
    ["a line separator", `uno${String.fromCharCode(0x2028)}dos`],
    ["a paragraph separator", `uno${String.fromCharCode(0x2029)}dos`],
  ] as const) {
    test(`${name} in a text is a field error`, () => {
      for (const key of ["eyebrow", "title", "body", "button"] as const) {
        expect(
          refusedAt(
            input({ content: { es: text(), en: text({ [key]: bad }) } }),
          ),
        ).toBe(`content.en.${key}`);
      }
    });
  }

  test("a pasted line break in the body is an error on the body, not a silent change of the text", () => {
    const parsed = promoModalSchema.safeParse(
      input({ content: { es: text({ body: "uno\n\ndos" }), en: text() } }),
    );
    expect(parsed.success).toBe(false);
    expect(
      !parsed.success && parsed.error.issues.map((i) => i.message),
    ).toContain("plainTextOnly");
  });

  test("accents, the euro sign, quotes, emoji and an ampersand are text", () => {
    for (const ok of [
      "Cuánto cuesta: 10 € — ¡hoy!",
      "“Reservar”",
      "Tom & Jerry",
      "Hola 🌴",
      "👩‍⚕️",
      "it's",
    ]) {
      expect(isPlainText(ok)).toBe(true);
    }
  });

  test("the check is by what the text IS, not how it is written", () => {
    expect(isPlainText("&lt;b&gt;")).toBe(true);
    expect(isPlainText("＜b＞")).toBe(true);
    expect(isPlainText("<")).toBe(false);
  });
});

describe("the caps", () => {
  test.each(["eyebrow", "title", "body", "button"] as const)(
    "%s holds its cap and refuses one more",
    (key) => {
      const cap = PROMO_LIMITS[key];
      const at = (n: number) =>
        input({ content: { es: text({ [key]: "a".repeat(n) }), en: text() } });
      expect(promoModalSchema.safeParse(at(cap)).success).toBe(true);
      expect(refusedAt(at(cap + 1))).toBe(`content.es.${key}`);
    },
  );

  test("the cap counts the text as it will be stored: trimmed", () => {
    const cap = PROMO_LIMITS.title;
    const padded = ` ${"a".repeat(cap)} `;
    expect(
      promoModalSchema.safeParse(
        input({ content: { es: text({ title: padded }), en: text() } }),
      ).success,
    ).toBe(true);
  });

  test("the caps are the ones the brief set", () => {
    expect(PROMO_LIMITS).toEqual({
      eyebrow: 60,
      title: 80,
      body: 400,
      button: 40,
      delaySeconds: 60,
    });
  });

  test("the wait is a whole number of seconds from 0 to 60", () => {
    for (const ok of [0, 1, 5, 60]) {
      expect(
        promoModalSchema.safeParse(input({ delaySeconds: ok })).success,
      ).toBe(true);
    }
    for (const bad of [-1, 61, 1.5, Number.NaN, Infinity]) {
      expect(refusedAt(input({ delaySeconds: bad }))).toBe("delaySeconds");
    }
    expect(refusedAt(input({ delaySeconds: "5" as unknown as number }))).toBe(
      "delaySeconds",
    );
  });
});

describe("a text may be half written; a language needs a title and a button to be shown", () => {
  test("the stored shape accepts empty texts in both languages", () => {
    const empty = { eyebrow: "", title: "", body: "", button: "" };
    const parsed = promoModalSchema.safeParse(
      input({ enabled: false, content: { es: empty, en: empty } }),
    );
    expect(parsed.success).toBe(true);
  });

  test("complete is a title and a button; the eyebrow and the body are optional", () => {
    expect(isPromoTextComplete({ title: "T", button: "B" })).toBe(true);
    expect(isPromoTextComplete({ title: "T", button: "" })).toBe(false);
    expect(isPromoTextComplete({ title: "", button: "B" })).toBe(false);
    expect(isPromoTextComplete({ title: "  ", button: "B" })).toBe(false);
  });

  test("the languages that cannot be shown yet", () => {
    expect(
      incompletePromoLocales({
        es: { title: "T", button: "B" },
        en: { title: "", button: "B" },
      }),
    ).toEqual(["en"]);
    expect(
      incompletePromoLocales({
        es: { title: "T", button: "B" },
        en: { title: "T", button: "B" },
      }),
    ).toEqual([]);
  });
});

describe("the dates", () => {
  const day = "2026-12-01T00:00:00.000Z";
  const later = "2026-12-24T23:59:59.999Z";

  test("an instant with its zone is kept, written in UTC", () => {
    const parsed = promoModalSchema.safeParse(
      input({
        startsAt: "2026-12-01T00:00:00+00:00",
        endsAt: "2026-12-24T23:59:59.999Z",
      }),
    );
    expect(
      parsed.success && [parsed.data.startsAt, parsed.data.endsAt],
    ).toEqual([day, later]);
  });

  test("an end after the start, or either alone, is fine; an end that is not after the start is refused on the end", () => {
    expect(
      promoModalSchema.safeParse(input({ startsAt: day, endsAt: later }))
        .success,
    ).toBe(true);
    expect(promoModalSchema.safeParse(input({ startsAt: day })).success).toBe(
      true,
    );
    expect(promoModalSchema.safeParse(input({ endsAt: later })).success).toBe(
      true,
    );
    expect(refusedAt(input({ startsAt: later, endsAt: day }))).toBe("endsAt");
    expect(refusedAt(input({ startsAt: day, endsAt: day }))).toBe("endsAt");
  });

  test("a bare day, an impossible date, no zone and a year out of range are refused", () => {
    for (const bad of [
      "2026-12-01",
      "2026-02-30T00:00:00Z",
      "2026-12-01T00:00:00",
      "1999-12-31T23:59:59Z",
      "2100-01-02T00:00:00Z",
      "not a date",
    ]) {
      expect(refusedAt(input({ startsAt: bad }))).toBe("startsAt");
      expect(refusedAt(input({ endsAt: bad }))).toBe("endsAt");
    }
  });
});

describe("strict: no key the form does not have", () => {
  test("an extra key at the top refuses the whole save", () => {
    expect(
      promoModalSchema.safeParse({ ...input(), updatedBy: "x" }).success,
    ).toBe(false);
    expect(promoModalSchema.safeParse({ ...input(), version: 3 }).success).toBe(
      false,
    );
  });

  test("an extra key inside a language, or a third language, refuses it too", () => {
    const base = input();
    expect(
      promoModalSchema.safeParse({
        ...base,
        content: { ...base.content, es: { ...base.content.es, html: "<b>" } },
      }).success,
    ).toBe(false);
    expect(
      promoModalSchema.safeParse({
        ...base,
        content: { ...base.content, fr: text() },
      }).success,
    ).toBe(false);
  });

  test("a missing key, or a language missing, is refused", () => {
    const { content, ...noContent } = input();
    void content;
    expect(promoModalSchema.safeParse(noContent).success).toBe(false);
    expect(
      promoModalSchema.safeParse({ ...input(), content: { es: text() } })
        .success,
    ).toBe(false);
    expect(promoModalSchema.safeParse(null).success).toBe(false);
    expect(promoModalSchema.safeParse("hola").success).toBe(false);
  });

  test("a string where a boolean goes is refused", () => {
    expect(refusedAt({ ...input(), enabled: "true" })).toBe("enabled");
  });
});

describe("the setting of a window nobody has saved", () => {
  test("is switched off, with no coupon, no dates and empty texts in both languages", () => {
    const d = defaultPromoModal();
    expect(d.enabled).toBe(false);
    expect(d.couponCode).toBeNull();
    expect(d.startsAt).toBeNull();
    expect(d.endsAt).toBeNull();
    for (const locale of ["es", "en"] as const) {
      expect(d.content[locale]).toEqual({
        eyebrow: "",
        title: "",
        body: "",
        button: "",
      });
    }
  });

  test("passes the very schema the setting is parsed with, so a draft saved as it stands reads back", () => {
    const d = defaultPromoModal();
    const parsed = promoModalSchema.safeParse(d);
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data).toEqual(d);
  });

  test("is a new object every time: what one caller edits is not what the next gets", () => {
    const a = defaultPromoModal();
    a.enabled = true;
    a.content.es.title = "mutated";
    const b = defaultPromoModal();
    expect(b.enabled).toBe(false);
    expect(b.content.es.title).toBe("");
    expect(b.content.es).not.toBe(a.content.es);
  });
});

describe("what a stored value is", () => {
  test("a window reads back; anything else is null, never a throw", () => {
    expect(parsePromoModal(defaultPromoModal())).toEqual(defaultPromoModal());
    for (const bad of [
      undefined,
      null,
      "x",
      42,
      [],
      {},
      { enabled: true },
      { ...input(), content: "oops" },
      { ...input(), extra: 1 },
    ]) {
      expect(parsePromoModal(bad)).toBeNull();
    }
  });
});
