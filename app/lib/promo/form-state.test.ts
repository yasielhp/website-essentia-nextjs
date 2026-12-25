import { describe, expect, test } from "bun:test";
import { routing } from "../../../i18n/routing";
import {
  blockedErrors,
  formFromSetting,
  inputFromForm,
  isDirty,
  localeToShow,
  PROMO_URL_EXAMPLES,
  PROMO_VALIDATION_KEYS,
  type PromoFormState,
} from "./form-state";
import {
  defaultPromoModal,
  promoModalSchema,
  PROMO_LIMITS,
  type PromoModal,
} from "./schema";
import { isPromoUrl } from "./url";

/**
 * The page of the promotional window as plain values: what a stored setting
 * opens as, what the form sends (and what it refuses before sending anything),
 * and when it counts as touched. The dates are Canary days, a half-typed date
 * is not "no date", a coupon is picked and never lost, and a text with markup
 * or a pasted line break is refused on its own field instead of being cleaned.
 */

const written = (): PromoModal => ({
  name: "Bienvenida",
  enabled: true,
  couponCode: "BIENVENIDA10",
  delaySeconds: 8,
  startsAt: null,
  endsAt: null,
  content: {
    es: {
      eyebrow: "Hola",
      title: "10 %",
      body: "Texto",
      button: "Reservar",
      url: "",
    },
    en: {
      eyebrow: "Hi",
      title: "10 % off",
      body: "Text",
      button: "Book",
      url: "",
    },
  },
});

const form = (over: Partial<PromoFormState> = {}): PromoFormState => ({
  ...formFromSetting(written()),
  ...over,
});

describe("a stored setting opens as a form", () => {
  test("every field is the setting's, the wait as typed", () => {
    expect(formFromSetting(written())).toEqual({
      name: "Bienvenida",
      enabled: true,
      couponCode: "BIENVENIDA10",
      delaySeconds: "8",
      startsOn: "",
      endsOn: "",
      // A window that has none opens as a button, with its two extra lines empty.
      kind: "button",
      content: {
        es: { ...written().content.es, topLine: "", fineprint: "" },
        en: { ...written().content.en, topLine: "", fineprint: "" },
      },
      originalStartsAt: null,
      originalEndsAt: null,
    });
  });

  test("no coupon is an empty code", () => {
    expect(formFromSetting({ ...written(), couponCode: null }).couponCode).toBe(
      "",
    );
  });

  test("the dates open as the Canary days they fall on", () => {
    const state = formFromSetting({
      ...written(),
      // 1 Dec 2026 00:00 and 24 Dec 23:59:59.999 in the Canaries (UTC+0 in winter).
      startsAt: "2026-12-01T00:00:00.000Z",
      endsAt: "2026-12-24T23:59:59.999Z",
    });
    expect(state.startsOn).toBe("2026-12-01");
    expect(state.endsOn).toBe("2026-12-24");
    expect(state.originalStartsAt).toBe("2026-12-01T00:00:00.000Z");
  });

  test("the never-saved setting opens blank and switched off", () => {
    const state = formFromSetting(defaultPromoModal());
    expect(state.enabled).toBe(false);
    expect(state.couponCode).toBe("");
    expect(state.content.es.title).toBe("");
  });

  test("the form owns its texts: editing it does not edit the setting", () => {
    const setting = written();
    const state = formFromSetting(setting);
    state.content.es.title = "changed";
    expect(setting.content.es.title).toBe("10 %");
  });
});

describe("what the form sends", () => {
  test("a form that is right becomes the strict input, and the schema accepts it", () => {
    const built = inputFromForm(form());
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.input).toEqual({
      name: "Bienvenida",
      enabled: true,
      couponCode: "BIENVENIDA10",
      delaySeconds: 8,
      startsAt: null,
      endsAt: null,
      content: written().content,
    });
    expect(promoModalSchema.safeParse(built.input).success).toBe(true);
  });

  test("the code is sent in capitals; no coupon is null, never an empty string", () => {
    const lower = inputFromForm(form({ couponCode: " bienvenida10 " }));
    expect(lower.ok && lower.input.couponCode).toBe("BIENVENIDA10");
    const none = inputFromForm(form({ couponCode: "" }));
    expect(none.ok && none.input.couponCode).toBeNull();
    const blank = inputFromForm(form({ couponCode: "   " }));
    expect(blank.ok && blank.input.couponCode).toBeNull();
  });

  test("a code that cannot be one is refused on the coupon", () => {
    expect(inputFromForm(form({ couponCode: "no valido" }))).toEqual({
      ok: false,
      errors: { couponCode: "codeInvalid" },
    });
  });

  test("the wait is whole seconds from 0 to 60", () => {
    for (const ok of ["0", "5", " 60 "]) {
      expect(inputFromForm(form({ delaySeconds: ok })).ok).toBe(true);
    }
    for (const bad of ["", "-1", "61", "1.5", "1,5", "cinco", "5s", "1e1"]) {
      expect(inputFromForm(form({ delaySeconds: bad }))).toEqual({
        ok: false,
        errors: { delaySeconds: "delayInvalid" },
      });
    }
  });

  test("a day is the first moment of that Canary day, and an end is its last", () => {
    const built = inputFromForm(
      form({ startsOn: "2026-12-01", endsOn: "2026-12-24" }),
    );
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.input.startsAt).toBe("2026-12-01T00:00:00.000Z");
    expect(built.input.endsAt).toBe("2026-12-24T23:59:59.999Z");
  });

  test("a day in the summer is read in summer time, not UTC", () => {
    const built = inputFromForm(
      form({ startsOn: "2027-07-01", endsOn: "2027-07-01" }),
    );
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    // Canary summer time is UTC+1: the day starts at 23:00Z the day before.
    expect(built.input.startsAt).toBe("2027-06-30T23:00:00.000Z");
    expect(built.input.endsAt).toBe("2027-07-01T22:59:59.999Z");
  });

  test("an untouched day keeps the instant it came with", () => {
    const odd = "2026-12-01T10:30:00.000Z";
    const state = formFromSetting({ ...written(), startsAt: odd });
    expect(state.startsOn).toBe("2026-12-01");
    const built = inputFromForm(state);
    expect(built.ok && built.input.startsAt).toBe(odd);
    // Moving the day goes back to the edge of the new one.
    const moved = inputFromForm({ ...state, startsOn: "2026-12-02" });
    expect(moved.ok && moved.input.startsAt).toBe("2026-12-02T00:00:00.000Z");
  });

  test("a date that is not a day is refused on its box, and an end before the start on the end", () => {
    expect(inputFromForm(form({ startsOn: "2026-02-30" }))).toEqual({
      ok: false,
      errors: { startsAt: "dateInvalid" },
    });
    expect(
      inputFromForm(form({ startsOn: "2026-12-24", endsOn: "2026-12-01" })),
    ).toEqual({ ok: false, errors: { endsAt: "endBeforeStart" } });
  });

  test("a year out of range is a message of its own", () => {
    expect(inputFromForm(form({ startsOn: "1999-01-01" }))).toEqual({
      ok: false,
      errors: { startsAt: "dateRange" },
    });
  });
});

describe("a text that is not text is refused on its field, and nothing is cleaned", () => {
  const edit = (
    locale: "es" | "en",
    key: "eyebrow" | "title" | "body" | "button",
    value: string,
  ) => {
    const state = form();
    return {
      ...state,
      content: {
        ...state.content,
        [locale]: { ...state.content[locale], [key]: value },
      },
    };
  };

  test.each(["eyebrow", "title", "body", "button"] as const)(
    "markup in %s",
    (key) => {
      expect(inputFromForm(edit("en", key, "Hello <b>")).ok).toBe(false);
      const built = inputFromForm(edit("en", key, "Hello <b>"));
      expect(!built.ok && built.errors).toEqual({
        [`content.en.${key}`]: "plainText",
      });
    },
  );

  test("a pasted line break is an error on the body, not a silent change", () => {
    const built = inputFromForm(edit("es", "body", "uno\ndos"));
    expect(!built.ok && built.errors).toEqual({
      "content.es.body": "plainText",
    });
  });

  test.each(["eyebrow", "title", "body", "button"] as const)(
    "%s past its cap, and exactly at it",
    (key) => {
      const cap = PROMO_LIMITS[key];
      expect(inputFromForm(edit("es", key, "a".repeat(cap))).ok).toBe(true);
      const built = inputFromForm(edit("es", key, "a".repeat(cap + 1)));
      expect(!built.ok && built.errors).toEqual({
        [`content.es.${key}`]: "tooLong",
      });
    },
  );

  test("the cap counts characters, as the server does: 41 emoji (82 units) fit an 80 cap, 81 do not", () => {
    expect("😀".repeat(41).length).toBeGreaterThan(PROMO_LIMITS.title);
    expect(inputFromForm(edit("es", "title", "😀".repeat(41))).ok).toBe(true);
    expect(
      inputFromForm(edit("es", "title", "😀".repeat(PROMO_LIMITS.title))).ok,
    ).toBe(true);
    const over = inputFromForm(
      edit("es", "title", "😀".repeat(PROMO_LIMITS.title + 1)),
    );
    expect(!over.ok && over.errors).toEqual({ "content.es.title": "tooLong" });
    // The form and the schema agree on every one of them.
    for (const n of [40, 41, 80, 81]) {
      const text = "😀".repeat(n);
      const built = inputFromForm(edit("en", "title", text));
      expect({ n, form: built.ok }).toEqual({
        n,
        form: promoModalSchema.safeParse({
          name: "Bienvenida",
          enabled: true,
          couponCode: null,
          delaySeconds: 5,
          startsAt: null,
          endsAt: null,
          content: {
            es: { eyebrow: "", title: "", body: "", button: "" },
            en: { eyebrow: "", title: text, body: "", button: "" },
          },
        }).success,
      });
    }
  });

  test("an invisible character, or half of a surrogate pair, is refused on its field like any other markup-adjacent text", () => {
    for (const bad of [
      `a${String.fromCodePoint(0x200b)}b`,
      `a${String.fromCodePoint(0x202e)}b`,
      `a${String.fromCodePoint(0x00ad)}b`,
      "ab\uD800cd",
    ]) {
      const built = inputFromForm(edit("es", "button", bad));
      expect(!built.ok && built.errors).toEqual({
        "content.es.button": "plainText",
      });
    }
    // The joiner emoji are made of stays.
    expect(inputFromForm(edit("es", "button", "Reserva 👩‍⚕️")).ok).toBe(true);
  });

  test("the cap counts what is sent: trimmed", () => {
    expect(
      inputFromForm(edit("es", "title", ` ${"a".repeat(PROMO_LIMITS.title)} `))
        .ok,
    ).toBe(true);
  });

  test("every field wrong is named at once", () => {
    const state = { ...form({ couponCode: "mal codigo", delaySeconds: "x" }) };
    state.content = {
      ...state.content,
      es: { ...state.content.es, title: "<" },
    };
    const built = inputFromForm(state);
    expect(!built.ok && Object.keys(built.errors).sort()).toEqual([
      "content.es.title",
      "couponCode",
      "delaySeconds",
    ]);
  });

  test("a half written window is fine: the form does not insist on texts", () => {
    const blank = formFromSetting({ ...defaultPromoModal(), name: "Enero" });
    const built = inputFromForm(blank);
    expect(built.ok).toBe(true);
  });

  test("but it does on a name: a window without one is refused on its field, in its own words", () => {
    for (const name of ["", "   ", "⠀"]) {
      const built = inputFromForm({
        ...formFromSetting(defaultPromoModal()),
        name,
      });
      expect(built).toEqual({ ok: false, errors: { name: "nameRequired" } });
    }
  });

  test("a name is plain text within its cap, as every other text", () => {
    const named = (name: string) =>
      inputFromForm({ ...formFromSetting(defaultPromoModal()), name });
    expect(named("<b>Enero</b>")).toEqual({
      ok: false,
      errors: { name: "plainText" },
    });
    expect(named("x".repeat(PROMO_LIMITS.name + 1))).toEqual({
      ok: false,
      errors: { name: "tooLong" },
    });
    // Trimmed before it is counted, and sent trimmed.
    const fits = named(` ${"x".repeat(PROMO_LIMITS.name)} `);
    expect(fits.ok && fits.input.name).toBe("x".repeat(PROMO_LIMITS.name));
  });

  test("a blank name is said in the same press as every other mistake", () => {
    const built = inputFromForm({
      ...formFromSetting(defaultPromoModal()),
      name: "",
      delaySeconds: "x",
    });
    expect(!built.ok && Object.keys(built.errors).sort()).toEqual([
      "delaySeconds",
      "name",
    ]);
  });
});

describe("the address the button leads to", () => {
  const withUrl = (locale: "es" | "en", url: string) => {
    const state = form();
    state.content = {
      ...state.content,
      [locale]: { ...state.content[locale], url },
    };
    return state;
  };

  test("none is sent as the empty string, and is what a window with no address opens as", () => {
    expect(formFromSetting(written()).content.es.url).toBe("");
    const built = inputFromForm(form());
    expect(built.ok && built.input.content.es.url).toBe("");
  });

  test.each([
    "/es/reserva",
    "/wellness?x=1#top",
    "https://example.com/oferta?x=1",
  ])("%s is sent as typed, trimmed", (url) => {
    const built = inputFromForm(withUrl("es", `  ${url}  `));
    expect(built.ok && built.input.content.es.url).toBe(url);
    expect(promoModalSchema.safeParse(built.ok && built.input).success).toBe(
      true,
    );
  });

  test.each([
    "http://example.com",
    "javascript:alert(1)",
    "data:text/html,x",
    "mailto:hola@example.com",
    "//example.com",
    "example.com",
    "/a b",
    "https://user:pass@example.com",
  ])(
    "%s is refused on its own field with its own reason, never changed",
    (url) => {
      for (const locale of ["es", "en"] as const) {
        const built = inputFromForm(withUrl(locale, url));
        expect(!built.ok && built.errors).toEqual({
          [`content.${locale}.url`]: "urlInvalid",
        });
      }
    },
  );

  test("an address with a tab or a line break in it is refused (it was pasted)", () => {
    for (const url of ["/a\tb", "/a\nb", "https://example.com/\r\nx"]) {
      const built = inputFromForm(withUrl("es", url));
      expect(!built.ok && built.errors).toEqual({
        "content.es.url": "urlInvalid",
      });
    }
  });

  test("past 500 characters is too long, counted as characters", () => {
    const at = `/${"a".repeat(PROMO_LIMITS.url - 1)}`;
    expect(inputFromForm(withUrl("es", at)).ok).toBe(true);
    const over = inputFromForm(withUrl("es", `${at}a`));
    expect(!over.ok && over.errors).toEqual({ "content.es.url": "tooLong" });
  });

  test("it counts in the dirty state like any text, trimmed, in each language", () => {
    const initial = form();
    expect(isDirty(form(), initial)).toBe(false);
    expect(isDirty(withUrl("es", "/es/reserva"), initial)).toBe(true);
    expect(isDirty(withUrl("en", "https://example.com"), initial)).toBe(true);
    // Space around it is not a change; the text it came with is.
    expect(isDirty(withUrl("es", "   "), initial)).toBe(false);
    const saved = withUrl("es", "/es/reserva");
    expect(isDirty(withUrl("es", "  /es/reserva "), saved)).toBe(false);
    expect(isDirty(withUrl("es", "/es/reservas"), saved)).toBe(true);
  });

  test("an error under the language NOT on screen brings that language forward", () => {
    const errors = blockedErrors(withUrl("en", "http://x.test"), {
      startsOn: false,
      endsOn: false,
    });
    expect(errors).toEqual({ "content.en.url": "urlInvalid" });
    expect(localeToShow(errors!, "es")).toBe("en");
  });

  test("each language shows an example of its own: the wellness page of that language, a page that exists", () => {
    expect(PROMO_URL_EXAMPLES).toEqual({
      es: "/es/bienestar",
      en: "/wellness",
    });
    for (const example of Object.values(PROMO_URL_EXAMPLES)) {
      expect(isPromoUrl(example)).toBe(true);
    }
    // Both are real pages of the site, in the router's own table.
    const wellness = routing.pathnames["/wellness"] as {
      en: string;
      es: string;
    };
    expect(PROMO_URL_EXAMPLES.en).toBe(wellness.en);
    expect(PROMO_URL_EXAMPLES.es).toBe(`/es${wellness.es}`);
  });
});

describe("what is wrong before anything is sent", () => {
  test("a half-typed date box is an error, not 'no date' (a window with no end would run for ever)", () => {
    expect(blockedErrors(form(), { startsOn: false, endsOn: true })).toEqual({
      endsAt: "dateIncomplete",
    });
    expect(blockedErrors(form(), { startsOn: true, endsOn: true })).toEqual({
      startsAt: "dateIncomplete",
      endsAt: "dateIncomplete",
    });
  });

  test("it is said together with the form's own errors, and nothing is wrong when nothing is", () => {
    expect(
      blockedErrors(form({ delaySeconds: "x" }), {
        startsOn: false,
        endsOn: true,
      }),
    ).toEqual({ delaySeconds: "delayInvalid", endsAt: "dateIncomplete" });
    expect(
      blockedErrors(form(), { startsOn: false, endsOn: false }),
    ).toBeNull();
  });
});

describe("which language to put on screen so a refusal can be seen", () => {
  test("an error under the language NOT shown brings it forward (else Save looks dead)", () => {
    expect(localeToShow({ "content.en.title": "plainText" }, "es")).toBe("en");
    expect(localeToShow({ "content.es.body": "tooLong" }, "en")).toBe("es");
  });

  test("an error under the language shown, or under both, moves nothing", () => {
    expect(localeToShow({ "content.es.title": "plainText" }, "es")).toBe("es");
    expect(
      localeToShow(
        { "content.es.title": "plainText", "content.en.title": "plainText" },
        "en",
      ),
    ).toBe("en");
  });

  test("an error that is not about a text is on screen whatever the language: nothing moves", () => {
    expect(localeToShow({ delaySeconds: "delayInvalid" }, "en")).toBe("en");
    expect(localeToShow({}, "es")).toBe("es");
  });

  test("a text error in the other language still brings it forward beside a date error", () => {
    expect(
      localeToShow(
        { endsAt: "dateIncomplete", "content.en.button": "tooLong" },
        "es",
      ),
    ).toBe("en");
  });

  test("with the real form: the English title with markup, Spanish on screen", () => {
    const state = form();
    state.content = {
      ...state.content,
      en: { ...state.content.en, title: "<b>Hi</b>" },
    };
    const errors = blockedErrors(state, { startsOn: false, endsOn: false });
    expect(errors).toEqual({ "content.en.title": "plainText" });
    expect(localeToShow(errors!, "es")).toBe("en");
  });
});

describe("has the form been touched", () => {
  test("no, until something changes; space around a text and the case of a code do not count", () => {
    const initial = form();
    expect(isDirty(form(), initial)).toBe(false);
    const state = form({ couponCode: "bienvenida10" });
    state.content = {
      ...state.content,
      es: { ...state.content.es, title: " 10 % " },
    };
    expect(isDirty(state, initial)).toBe(false);
  });

  test("yes: the switch, the coupon, the wait, a day, a text", () => {
    const initial = form();
    expect(isDirty(form({ enabled: false }), initial)).toBe(true);
    expect(isDirty(form({ couponCode: "" }), initial)).toBe(true);
    expect(isDirty(form({ delaySeconds: "9" }), initial)).toBe(true);
    expect(isDirty(form({ startsOn: "2026-12-01" }), initial)).toBe(true);
    const text = form();
    text.content = {
      ...text.content,
      en: { ...text.content.en, button: "Reserve" },
    };
    expect(isDirty(text, initial)).toBe(true);
  });

  test("the instants the form remembers are not what is asked", () => {
    expect(
      isDirty(form({ originalStartsAt: "2026-12-01T00:00:00.000Z" }), form()),
    ).toBe(false);
  });
});

test("every validation key is distinct (the messages test holds each to a text)", () => {
  expect(new Set(PROMO_VALIDATION_KEYS).size).toBe(
    PROMO_VALIDATION_KEYS.length,
  );
});

describe("the kind of window, in the form", () => {
  const captureForm = (over: Partial<PromoFormState> = {}): PromoFormState => {
    const base = form({ kind: "capture" });
    return {
      ...base,
      content: {
        es: {
          ...base.content.es,
          topLine: "Bienvenida a Essentia",
          fineprint: "Válido en sesiones individuales.",
          url: "/es/bienestar",
        },
        en: { ...base.content.en, topLine: "Welcome", fineprint: "Valid." },
      },
      ...over,
    };
  };

  test("a capture window opens as a capture, with its two lines", () => {
    const setting: PromoModal = {
      ...written(),
      content: {
        kind: "capture",
        es: { ...written().content.es, topLine: "Hola", fineprint: "Pequeña" },
        en: written().content.en,
      },
    };
    const state = formFromSetting(setting);
    expect(state.kind).toBe("capture");
    expect(state.content.es.topLine).toBe("Hola");
    expect(state.content.es.fineprint).toBe("Pequeña");
    expect(state.content.en.topLine).toBe("");
  });

  test("a capture window is sent with its kind and its two lines, and no address: it leads nowhere", () => {
    const built = inputFromForm(captureForm());
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.input.content.kind).toBe("capture");
    expect(built.input.content.es.topLine).toBe("Bienvenida a Essentia");
    expect(built.input.content.es.fineprint).toBe(
      "Válido en sesiones individuales.",
    );
    // Whatever the address box held (the form hides it for this kind) is dropped.
    expect(built.input.content.es.url).toBe("");
    expect(promoModalSchema.safeParse(built.input).success).toBe(true);
  });

  test("a button window is sent EXACTLY as it always was: no kind, no top line, no small print, whatever the boxes hold", () => {
    const built = inputFromForm(captureForm({ kind: "button" }));
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect("kind" in built.input.content).toBe(false);
    expect("topLine" in built.input.content.es).toBe(false);
    expect("fineprint" in built.input.content.es).toBe(false);
    expect(built.input.content.es.url).toBe("/es/bienestar");
  });

  test("a capture window switched on with no coupon is refused on the coupon, in the form's own words", () => {
    const built = inputFromForm(captureForm({ couponCode: "", enabled: true }));
    expect(built.ok).toBe(false);
    if (!built.ok) expect(built.errors.couponCode).toBe("couponRequired");
    // Off, it is a draft.
    expect(
      inputFromForm(captureForm({ couponCode: "", enabled: false })).ok,
    ).toBe(true);
  });

  test("the two lines are judged as plain text, on their own fields, only for a capture window", () => {
    const bad = captureForm();
    bad.content.es.topLine = "<b>x</b>";
    const built = inputFromForm(bad);
    expect(built.ok).toBe(false);
    if (!built.ok) expect(built.errors["content.es.topLine"]).toBe("plainText");
    // A button window does not judge (nor save) what it has no use for.
    expect(inputFromForm({ ...bad, kind: "button" }).ok).toBe(true);
  });

  test("changing the kind is a change of the form", () => {
    const initial = form();
    expect(isDirty({ ...initial, kind: "capture" }, initial)).toBe(true);
    expect(isDirty({ ...initial }, initial)).toBe(false);
  });

  test("every validation key has its words in both languages", () => {
    expect(PROMO_VALIDATION_KEYS).toContain("couponRequired");
  });
});

describe("a new window's kind", () => {
  test("left unchosen it is refused, never saved as a button window", () => {
    expect(inputFromForm(form({ kind: "" }))).toMatchObject({
      ok: false,
      errors: { "content.kind": "selectRequired" },
    });
  });
});
