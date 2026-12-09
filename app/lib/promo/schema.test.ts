import { describe, expect, test } from "bun:test";
import {
  codePointLength,
  defaultPromoModal,
  fieldOf,
  fieldOfPath,
  incompletePromoLocales,
  isPlainText,
  isPromoTextComplete,
  isCaptureWithoutCoupon,
  parsePromoModal,
  promoModalSchema,
  promoStoredSchema,
  PROMO_KINDS,
  PROMO_LIMITS,
  PROMO_TEXT_KEYS,
  type PromoModalInput,
} from "./schema";

/**
 * What the promotional window may hold: plain text only (refused, never
 * stripped), a cap on each text, a coupon code in capitals, a bounded wait,
 * dates that say what they mean, no key the form does not have, a name. And
 * that a new window, once named, is a value this very schema accepts.
 */

const text = (over: Partial<PromoModalInput["content"]["es"]> = {}) => ({
  eyebrow: "Bienvenida",
  title: "10 % en tu primera sesión",
  body: "Reserva online y se descuenta al pagar.",
  button: "Reservar",
  ...over,
});

const input = (over: Partial<PromoModalInput> = {}): PromoModalInput => ({
  name: "Bienvenida · apertura",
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

const cp = (...codes: number[]) => String.fromCodePoint(...codes);

describe("what cannot be seen is not text", () => {
  const title = (value: string) =>
    input({ content: { es: text({ title: value }), en: text() } });

  test.each([
    ["a zero-width space", cp(0x200b)],
    ["a zero-width non-joiner", cp(0x200c)],
    ["a left-to-right mark", cp(0x200e)],
    ["a right-to-left mark", cp(0x200f)],
    ["a right-to-left override", cp(0x202e)],
    ["a left-to-right embedding", cp(0x202a)],
    ["a bidirectional isolate", cp(0x2066)],
    ["a pop isolate", cp(0x2069)],
    ["a word joiner", cp(0x2060)],
    ["a soft hyphen", cp(0x00ad)],
    ["a mongolian vowel separator", cp(0x180e)],
    ["an invisible separator", cp(0x2063)],
    ["a tag character", cp(0xe0067)],
  ] as const)("%s, inside a word, is refused on its field", (_name, bad) => {
    for (const where of [`a${bad}b`, `${bad}ab`, `ab${bad}`]) {
      expect(isPlainText(where)).toBe(false);
      expect(refusedAt(title(where))).toBe("content.es.title");
    }
  });

  test("a byte order mark in the middle is refused (at the edges it is trimmed away with the other white space)", () => {
    expect(isPlainText(`a${cp(0xfeff)}b`)).toBe(false);
    expect(refusedAt(title(`a${cp(0xfeff)}b`))).toBe("content.es.title");
    const parsed = promoModalSchema.safeParse(title(`${cp(0xfeff)}Hola`));
    expect(parsed.success && parsed.data.content.es.title).toBe("Hola");
  });

  test("the zero-width joiner stays: emoji sequences are made of it", () => {
    for (const ok of ["👩‍⚕️", "👨‍👩‍👧", "🏳️‍🌈", `a${cp(0x200d)}b`]) {
      expect(isPlainText(ok)).toBe(true);
    }
    expect(promoModalSchema.safeParse(title("Hola 👩‍⚕️")).success).toBe(true);
  });

  test("a string with half of a surrogate pair is not well formed and is refused", () => {
    for (const bad of ["ab\uD800cd", "ab\uDC00cd", "\uD83D", "x\uD83D"]) {
      expect(isPlainText(bad)).toBe(false);
      expect(refusedAt(title(bad))).toBe("content.es.title");
    }
    // A whole pair is a character.
    expect(isPlainText("😀")).toBe(true);
    expect(isPlainText("\uD83D\uDE00")).toBe(true);
  });

  test("the other fields are held to the same rule", () => {
    for (const key of ["eyebrow", "body", "button"] as const) {
      expect(
        refusedAt(
          input({
            content: { es: text(), en: text({ [key]: `a${cp(0x202e)}b` }) },
          }),
        ),
      ).toBe(`content.en.${key}`);
    }
  });

  test("letters with accents, the euro sign and ordinary punctuation are untouched by all this", () => {
    for (const ok of ["Reserva ya: ¡10 € menos!", "ñandú — “sí”", "Ça va?"]) {
      expect(isPlainText(ok)).toBe(true);
    }
  });
});

describe("a language is complete only with something a visitor can see", () => {
  const complete = (title: string, button = "Reservar") =>
    isPromoTextComplete({ title, button });

  test.each([
    ["zero-width spaces", cp(0x200b, 0x200b)],
    ["a soft hyphen", cp(0x00ad)],
    ["a braille blank", cp(0x2800)],
    ["braille blanks and spaces", ` ${cp(0x2800)} ${cp(0x2800)} `],
    ["a Hangul filler", cp(0x3164)],
    ["the other Hangul fillers", cp(0x115f, 0x1160, 0xffa0)],
    ["a joiner", cp(0x200d)],
    ["a byte order mark", cp(0xfeff)],
    ["a word joiner", cp(0x2060)],
    ["a no-break space", cp(0x00a0)],
    ["an em space", cp(0x2003)],
    ["a mix of all of them", cp(0x200b, 0x00ad, 0x2800, 0x200d, 0x2060, 0x20)],
    ["nothing", ""],
    ["spaces", "   "],
  ] as const)(
    "a title of %s is not complete, nor is a button of it",
    (_n, blank) => {
      expect(complete(blank)).toBe(false);
      expect(isPromoTextComplete({ title: "Hola", button: blank })).toBe(false);
    },
  );

  test.each([
    ["a letter", "A"],
    ["a digit", "1"],
    ["punctuation", "!"],
    ["a symbol", "€"],
    ["a percent sign", "%"],
    ["an emoji", "🙂"],
    ["an emoji sequence", "👩‍⚕️"],
    ["a flag", "🇪🇸"],
    ["a letter among the blanks", `${cp(0x200b)}${cp(0x2800)}A${cp(0x00ad)}`],
    ["a word", "Reservar"],
    ["a letter that is not Latin", "予約"],
  ] as const)("%s is enough", (_n, visible) => {
    expect(complete(visible)).toBe(true);
    expect(isPromoTextComplete({ title: "Hola", button: visible })).toBe(true);
  });

  test("both a title and a button are needed", () => {
    expect(isPromoTextComplete({ title: "Hola", button: "" })).toBe(false);
    expect(isPromoTextComplete({ title: "", button: "Hola" })).toBe(false);
    expect(isPromoTextComplete({ title: "Hola", button: "Ir" })).toBe(true);
  });

  test("so the languages that cannot be shown are told by the same rule", () => {
    expect(
      incompletePromoLocales({
        es: { title: "Hola", button: "Ir" },
        en: { title: cp(0x200b), button: "Go" },
      }),
    ).toEqual(["en"]);
  });
});

describe("the address the button leads to", () => {
  const withUrl = (url: string, locale: "es" | "en" = "es") =>
    input({
      content: {
        es: text(locale === "es" ? { url } : {}),
        en: text(locale === "en" ? { url } : {}),
      },
    });
  const read = (value: unknown) => {
    const parsed = promoModalSchema.safeParse(value);
    return parsed.success ? parsed.data : null;
  };

  test("none is the empty string, and is what a window with no address reads as", () => {
    expect(read(withUrl(""))!.content.es.url).toBe("");
    expect(defaultPromoModal().content.es.url).toBe("");
  });

  test.each([
    "/es/reserva",
    "/booking?cupon=BIENVENIDA10",
    "/wellness#top",
    "https://example.com/oferta?x=1#a",
  ])("%s is kept exactly as typed", (url) => {
    expect(read(withUrl(url))!.content.es.url).toBe(url);
  });

  test("it is trimmed, like every text, and nothing else is done to it", () => {
    expect(read(withUrl("  /es/reserva  "))!.content.es.url).toBe(
      "/es/reserva",
    );
    expect(read(withUrl("   "))!.content.es.url).toBe("");
  });

  test.each([
    ["http://example.com", "plain http"],
    ["javascript:alert(1)", "a script"],
    ["data:text/html,x", "data"],
    ["mailto:hola@example.com", "a mail link"],
    ["//example.com", "another site's address without its scheme"],
    ["/\\example.com", "a slash and a backslash"],
    ["example.com", "a bare host"],
    ["/a b", "a space inside"],
    ["/a\tb", "a tab inside"],
    ["/a\nb", "a line break inside"],
    ['/a"b', "a quote"],
    ["/a'b", "an apostrophe"],
    ["/a<b", "an angle bracket"],
    ["https://user:pass@example.com", "credentials"],
    [`/a${cp(0x200b)}b`, "a zero-width space"],
  ] as const)(
    "%s (%s) is refused on its field with its own reason, and is NOT changed into something that would pass",
    (url) => {
      for (const locale of ["es", "en"] as const) {
        const parsed = promoModalSchema.safeParse(withUrl(url, locale));
        expect(parsed.success).toBe(false);
        expect(!parsed.success && fieldOf(parsed.error)).toBe(
          `content.${locale}.url`,
        );
        expect(
          !parsed.success && parsed.error.issues.map((i) => i.message),
        ).toEqual(["urlInvalid"]);
      }
    },
  );

  test("each language has its own address", () => {
    const parsed = read(
      input({
        content: {
          es: text({ url: "/es/reserva" }),
          en: text({ url: "https://example.com/en" }),
        },
      }),
    )!;
    expect(parsed.content.es.url).toBe("/es/reserva");
    expect(parsed.content.en.url).toBe("https://example.com/en");
  });

  test("the cap is 500 characters, counted as code points", () => {
    const atCap = `/${"a".repeat(PROMO_LIMITS.url - 1)}`;
    expect(read(withUrl(atCap))).not.toBeNull();
    const over = promoModalSchema.safeParse(withUrl(`${atCap}a`));
    expect(over.success).toBe(false);
    expect(!over.success && fieldOf(over.error)).toBe("content.es.url");
    expect(!over.success && over.error.issues.map((i) => i.message)).toContain(
      "tooLong",
    );
  });

  test("a window saved before the field existed, with no address anywhere, still reads: the address is none", () => {
    const old = {
      name: "Bienvenida · apertura",
      enabled: true,
      couponCode: null,
      delaySeconds: 5,
      startsAt: null,
      endsAt: null,
      content: {
        es: { eyebrow: "", title: "Hola", body: "", button: "Reservar" },
        en: { eyebrow: "", title: "Hello", body: "", button: "Book" },
      },
    };
    const parsed = read(old)!;
    expect(parsed.content.es.url).toBe("");
    expect(parsed.content.en.url).toBe("");
    expect(parsePromoModal(old)).toEqual(parsed);
  });

  test("it is still a strict shape: another key beside the address refuses the save", () => {
    const base = input();
    expect(
      promoModalSchema.safeParse({
        ...base,
        content: {
          ...base.content,
          es: { ...base.content.es, href: "/a" },
        },
      }).success,
    ).toBe(false);
  });

  test("the address is a text key like the others: the form and the messages enumerate it", () => {
    expect(PROMO_TEXT_KEYS).toEqual([
      "eyebrow",
      "title",
      "body",
      "button",
      "url",
      "topLine",
      "fineprint",
    ]);
  });
});

describe("the caps count characters, not UTF-16 units", () => {
  const holds = (key: "eyebrow" | "title" | "body" | "button", value: string) =>
    promoModalSchema.safeParse(
      input({ content: { es: text({ [key]: value }), en: text() } }),
    ).success;

  test("a code point is one, whatever it takes to store", () => {
    expect(codePointLength("")).toBe(0);
    expect(codePointLength("abc")).toBe(3);
    expect(codePointLength("😀")).toBe(1);
    expect("😀".length).toBe(2);
    expect(codePointLength("😀".repeat(41))).toBe(41);
    expect(codePointLength("a😀é")).toBe(3);
    // A sequence is several code points: the joiner and the selector count.
    expect(codePointLength("👩‍⚕️")).toBe(4);
  });

  test("41 emoji (82 units) are inside an 80 cap, 80 are, and 81 are not", () => {
    expect("😀".repeat(41).length).toBeGreaterThan(PROMO_LIMITS.title);
    expect(holds("title", "😀".repeat(41))).toBe(true);
    expect(holds("title", "😀".repeat(PROMO_LIMITS.title))).toBe(true);
    expect(holds("title", "😀".repeat(PROMO_LIMITS.title + 1))).toBe(false);
  });

  test("the same on every field, at its own cap", () => {
    for (const key of ["eyebrow", "title", "body", "button"] as const) {
      const cap = PROMO_LIMITS[key];
      expect(holds(key, "😀".repeat(cap))).toBe(true);
      expect(holds(key, "😀".repeat(cap + 1))).toBe(false);
      expect(holds(key, `${"a".repeat(cap - 1)}😀`)).toBe(true);
      expect(holds(key, `${"a".repeat(cap)}😀`)).toBe(false);
    }
  });

  test("a text refused for its length is refused on its field with the length's own reason", () => {
    const parsed = promoModalSchema.safeParse(
      input({
        content: {
          es: text({ title: "😀".repeat(PROMO_LIMITS.title + 1) }),
          en: text(),
        },
      }),
    );
    expect(parsed.success).toBe(false);
    expect(
      !parsed.success && parsed.error.issues.map((i) => i.message),
    ).toEqual(["tooLong"]);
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
      name: 80,
      eyebrow: 60,
      topLine: 60,
      title: 80,
      body: 400,
      button: 40,
      fineprint: 200,
      url: 500,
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

describe("the window's name", () => {
  test("is kept trimmed, and a name of 80 characters (emoji counted as one) is fine", () => {
    const parsed = promoModalSchema.safeParse(input({ name: "  Enero  " }));
    expect(parsed.success && parsed.data.name).toBe("Enero");
    expect(
      promoModalSchema.safeParse(input({ name: "a".repeat(PROMO_LIMITS.name) }))
        .success,
    ).toBe(true);
    expect(
      promoModalSchema.safeParse(
        input({ name: "🌴".repeat(PROMO_LIMITS.name) }),
      ).success,
    ).toBe(true);
  });

  test("past 80 it is too long, on its field", () => {
    const parsed = promoModalSchema.safeParse(
      input({ name: "a".repeat(PROMO_LIMITS.name + 1) }),
    );
    expect(!parsed.success && fieldOf(parsed.error)).toBe("name");
    expect(
      !parsed.success && parsed.error.issues.map((issue) => issue.message),
    ).toEqual(["tooLong"]);
  });

  test("blank, spaces only or characters that draw nothing is `nameRequired`, on its field", () => {
    for (const blank of ["", "   ", "\u2800", "\u3164 "]) {
      const parsed = promoModalSchema.safeParse(input({ name: blank }));
      expect(!parsed.success && fieldOf(parsed.error)).toBe("name");
      expect(
        !parsed.success && parsed.error.issues.map((issue) => issue.message),
      ).toEqual(["nameRequired"]);
    }
  });

  test("plain text like every other text: markup and a line break are refused", () => {
    for (const bad of ["Enero <b>", "uno\ndos", "a\u200Bb"]) {
      expect(refusedAt(input({ name: bad }))).toBe("name");
    }
  });

  test("it is required: a window without the key is refused on it", () => {
    const { name, ...rest } = input();
    void name;
    expect(refusedAt(rest)).toBe("name");
  });
});

describe("a new window", () => {
  test("is switched off, unnamed, with no coupon, no dates and empty texts in both languages", () => {
    const d = defaultPromoModal();
    expect(d.name).toBe("");
    expect(d.enabled).toBe(false);
    expect(d.couponCode).toBeNull();
    expect(d.startsAt).toBeNull();
    expect(d.endsAt).toBeNull();
    // The shape the live site reads: no kind, no top line, no small print.
    expect("kind" in d.content).toBe(false);
    for (const locale of ["es", "en"] as const) {
      expect(d.content[locale]).toEqual({
        eyebrow: "",
        title: "",
        body: "",
        button: "",
        url: "",
      });
    }
  });

  test("with a name filled in, passes the very schema a window is parsed with, so a draft saved as it stands reads back", () => {
    const d = { ...defaultPromoModal(), name: "Enero" };
    const parsed = promoModalSchema.safeParse(d);
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data).toEqual(d);
  });

  test("without one it does not: a window is saved with a name", () => {
    expect(refusedAt(defaultPromoModal())).toBe("name");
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
    const named = { ...defaultPromoModal(), name: "Enero" };
    expect(parsePromoModal(named)).toEqual(named);
    expect(parsePromoModal(defaultPromoModal())).toBeNull();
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

describe("the kind of window", () => {
  const capture = (over: Partial<PromoModalInput> = {}) =>
    input({
      content: {
        kind: "capture",
        es: text({
          topLine: "Bienvenida a Essentia",
          fineprint: "Válido en sesiones individuales. No aplicable a bonos.",
        }),
        en: text({ topLine: "Welcome to Essentia" }),
      },
      ...over,
    });

  test("a window saved before kinds existed has none, and is read as it was: `kind`, `topLine` and `fineprint` stay absent", () => {
    const parsed = promoModalSchema.safeParse(input());
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect("kind" in parsed.data.content).toBe(false);
      expect("topLine" in parsed.data.content.es).toBe(false);
      expect("fineprint" in parsed.data.content.es).toBe(false);
    }
  });

  test("the kinds are the two words, and nothing else is accepted", () => {
    expect(PROMO_KINDS).toEqual(["button", "capture"]);
    for (const kind of ["button", "capture"] as const) {
      expect(
        promoModalSchema.safeParse(
          input({ content: { kind, es: text(), en: text() } }),
        ).success,
      ).toBe(true);
    }
    for (const kind of ["", "Capture", "email", null, 1]) {
      expect(
        promoModalSchema.safeParse({
          ...input(),
          content: { kind, es: text(), en: text() },
        }).success,
      ).toBe(false);
    }
  });

  test("a capture window is accepted with its two extra lines, trimmed and capped", () => {
    const parsed = promoModalSchema.safeParse(capture());
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.content.es.topLine).toBe(
      "Bienvenida a Essentia",
    );
    expect(
      refusedAt(
        capture({
          content: {
            kind: "capture",
            es: text({ topLine: "x".repeat(PROMO_LIMITS.topLine + 1) }),
            en: text(),
          },
        }),
      ),
    ).toBe("content.es.topLine");
    expect(
      refusedAt(
        capture({
          content: {
            kind: "capture",
            es: text({ fineprint: "x".repeat(PROMO_LIMITS.fineprint + 1) }),
            en: text(),
          },
        }),
      ),
    ).toBe("content.es.fineprint");
  });

  test("the two lines are plain text like the rest: markup and invisible characters are refused, never stripped", () => {
    for (const bad of ["<b>Hola</b>", "Hola\u200Bmundo", "Hola\nmundo"]) {
      expect(
        refusedAt(
          capture({
            content: {
              kind: "capture",
              es: text({ topLine: bad }),
              en: text(),
            },
          }),
        ),
      ).toBe("content.es.topLine");
      expect(
        refusedAt(
          capture({
            content: {
              kind: "capture",
              es: text({ fineprint: bad }),
              en: text(),
            },
          }),
        ),
      ).toBe("content.es.fineprint");
    }
  });

  test("a capture window switched on needs a coupon (it has a code to send): refused at the coupon", () => {
    expect(refusedAt(capture({ couponCode: null }))).toBe("couponCode");
    const refused = promoModalSchema.safeParse(capture({ couponCode: null }));
    expect(
      !refused.success && refused.error.issues.map((issue) => issue.message),
    ).toEqual(["couponRequired"]);
  });

  test("the rule is the save's, not the read's: a stored capture window left ON with no coupon still READS (so it can be listed, switched off and fixed), and its dates are still judged", () => {
    const stored = capture({ couponCode: null });
    const read = promoStoredSchema.safeParse(stored);
    expect(read.success).toBe(true);
    expect(read.success && read.data.content.kind).toBe("capture");
    expect(parsePromoModal(stored)).not.toBeNull();
    // The save still refuses it.
    expect(promoModalSchema.safeParse(stored).success).toBe(false);
    // The read still refuses what is not a window.
    expect(
      promoStoredSchema.safeParse(
        capture({
          startsAt: "2026-12-10T00:00:00.000Z",
          endsAt: "2026-12-01T00:00:00.000Z",
        }),
      ).success,
    ).toBe(false);
  });

  test("one rule names the window that may never be on: a capture one with no coupon", () => {
    const kinds = (kind?: "button" | "capture") => ({
      es: text(),
      en: text(),
      ...(kind ? { kind } : {}),
    });
    expect(
      isCaptureWithoutCoupon({ couponCode: null, content: kinds("capture") }),
    ).toBe(true);
    expect(
      isCaptureWithoutCoupon({ couponCode: "X10", content: kinds("capture") }),
    ).toBe(false);
    expect(
      isCaptureWithoutCoupon({ couponCode: null, content: kinds("button") }),
    ).toBe(false);
    expect(isCaptureWithoutCoupon({ couponCode: null, content: kinds() })).toBe(
      false,
    );
  });

  test("half written and off is allowed, as a half written text is", () => {
    expect(
      promoModalSchema.safeParse(capture({ couponCode: null, enabled: false }))
        .success,
    ).toBe(true);
  });

  test("a button window with no coupon is still the announcement it always was", () => {
    expect(
      promoModalSchema.safeParse(input({ couponCode: null })).success,
    ).toBe(true);
  });

  test("the kind is a field of the form a save can name", () => {
    expect(fieldOfPath(["content", "kind"])).toBe("content.kind");
    expect(fieldOfPath(["content", "es", "topLine"])).toBe(
      "content.es.topLine",
    );
    expect(fieldOfPath(["content", "en", "fineprint"])).toBe(
      "content.en.fineprint",
    );
  });
});
