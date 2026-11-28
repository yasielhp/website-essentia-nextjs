import { describe, expect, test } from "bun:test";
import {
  blockedErrors,
  formFromSetting,
  inputFromForm,
  isDirty,
  localeToShow,
  PROMO_VALIDATION_KEYS,
  type PromoFormState,
} from "./form-state";
import {
  defaultPromoModal,
  promoModalSchema,
  PROMO_LIMITS,
  type PromoModal,
} from "./schema";

/**
 * The page of the promotional window as plain values: what a stored setting
 * opens as, what the form sends (and what it refuses before sending anything),
 * and when it counts as touched. The dates are Canary days, a half-typed date
 * is not "no date", a coupon is picked and never lost, and a text with markup
 * or a pasted line break is refused on its own field instead of being cleaned.
 */

const written = (): PromoModal => ({
  enabled: true,
  couponCode: "BIENVENIDA10",
  delaySeconds: 8,
  startsAt: null,
  endsAt: null,
  content: {
    es: { eyebrow: "Hola", title: "10 %", body: "Texto", button: "Reservar" },
    en: { eyebrow: "Hi", title: "10 % off", body: "Text", button: "Book" },
  },
});

const form = (over: Partial<PromoFormState> = {}): PromoFormState => ({
  ...formFromSetting(written()),
  ...over,
});

describe("a stored setting opens as a form", () => {
  test("every field is the setting's, the wait as typed", () => {
    expect(formFromSetting(written())).toEqual({
      enabled: true,
      couponCode: "BIENVENIDA10",
      delaySeconds: "8",
      startsOn: "",
      endsOn: "",
      content: written().content,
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
    const blank = formFromSetting(defaultPromoModal());
    const built = inputFromForm(blank);
    expect(built.ok).toBe(true);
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
