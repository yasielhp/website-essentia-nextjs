import { describe, expect, test } from "bun:test";
import {
  choiceOf,
  cleanParams,
  filledBody,
  isTemplateLocale,
  PARAM_MAX,
  templateLocaleOf,
  templateRefusal,
  type InboxTemplateRow,
} from "./template-rules";

/**
 * Which templates the inbox may offer, in which language, and what may be typed
 * into their fields. Everything here is pure: the screen and the server read
 * the same answers.
 */

function row(over: Partial<InboxTemplateRow> = {}): InboxTemplateRow {
  return {
    id: "t1",
    name: "seguimos_por_aqui",
    language: "es",
    category: "UTILITY",
    status: "APPROVED",
    body: "Hola {{1}}, hemos leído tu mensaje. {{2}}",
    param_count: 2,
    unsupported_reason: null,
    buttons: [],
    ...over,
  };
}

describe("the language a conversation starts in", () => {
  test("English only for a contact who prefers it; Spanish otherwise, and when there is nobody", () => {
    expect(templateLocaleOf("en")).toBe("en");
    expect(templateLocaleOf("es")).toBe("es");
    expect(templateLocaleOf(null)).toBe("es");
    expect(templateLocaleOf(undefined)).toBe("es");
    expect(templateLocaleOf("fr")).toBe("es");
  });

  test("a locale is one of the two", () => {
    expect(isTemplateLocale("es")).toBe(true);
    expect(isTemplateLocale("en")).toBe(true);
    expect(isTemplateLocale("fr")).toBe(false);
    expect(isTemplateLocale(null)).toBe(false);
  });
});

describe("which template may be offered", () => {
  test("an approved utility template of the language, with nothing the dashboard cannot fill", () => {
    expect(templateRefusal(row(), "es")).toBeNull();
    expect(templateRefusal(row({ language: "es_ES" }), "es")).toBeNull();
    expect(templateRefusal(row({ language: "en_US" }), "en")).toBeNull();
  });

  test("not one that does not exist", () => {
    expect(templateRefusal(null, "es")).toBe("template_missing");
    expect(templateRefusal(undefined, "es")).toBe("template_missing");
  });

  test.each(["PENDING", "REJECTED", "PAUSED", "DISABLED", "draft"] as const)(
    "not one Meta has not approved (%s)",
    (status) => {
      expect(templateRefusal(row({ status }), "es")).toBe(
        "template_not_approved",
      );
    },
  );

  test("not one the dashboard cannot fill", () => {
    expect(
      templateRefusal(row({ unsupported_reason: "media_header" }), "es"),
    ).toBe("template_unsupported");
  });

  test("not one of the other language", () => {
    expect(templateRefusal(row({ language: "en" }), "es")).toBe(
      "template_language",
    );
    expect(templateRefusal(row({ language: "es" }), "en")).toBe(
      "template_language",
    );
  });

  test("never a MARKETING template: the client wrote first, she did not agree to marketing", () => {
    expect(templateRefusal(row({ category: "MARKETING" }), "es")).toBe(
      "template_category",
    );
  });

  test("not one with a button whose address ends in a variable: nothing here fills a button", () => {
    expect(
      templateRefusal(
        row({
          buttons: [
            { type: "URL", text: "Ver", url: "https://essentia.test/r/{{1}}" },
          ],
        }),
        "es",
      ),
    ).toBe("template_button");
    // A fixed address, and a quick reply, are fine.
    expect(
      templateRefusal(
        row({
          buttons: [
            { type: "URL", text: "Ver", url: "https://essentia.test/" },
            { type: "QUICK_REPLY", text: "Vale" },
          ],
        }),
        "es",
      ),
    ).toBeNull();
  });

  test("a row whose buttons are missing is read as having none", () => {
    expect(
      templateRefusal(
        row({ buttons: null as unknown as InboxTemplateRow["buttons"] }),
        "es",
      ),
    ).toBeNull();
  });
});

describe("what the picker is given", () => {
  test("only what is needed to choose a template and fill it in", () => {
    expect(choiceOf(row())).toEqual({
      id: "t1",
      name: "seguimos_por_aqui",
      language: "es",
      body: "Hola {{1}}, hemos leído tu mensaje. {{2}}",
      paramCount: 2,
    });
  });

  test("a count that is not a whole number is no fields at all", () => {
    expect(choiceOf(row({ param_count: Number.NaN })).paramCount).toBe(0);
    expect(choiceOf(row({ param_count: -3 })).paramCount).toBe(0);
  });
});

describe("what is typed into the fields", () => {
  test("each value is one line: whitespace collapsed, control characters gone", () => {
    expect(cleanParams(["  Ana \n  María ", "hola\tmundo\u0000"], 2)).toEqual({
      ok: true,
      values: ["Ana María", "hola mundo"],
    });
  });

  test("exactly as many as the template declares", () => {
    expect(cleanParams(["Ana"], 2)).toEqual({ ok: false, reason: "count" });
    expect(cleanParams(["Ana", "b", "c"], 2)).toEqual({
      ok: false,
      reason: "count",
    });
    expect(cleanParams([], 0)).toEqual({ ok: true, values: [] });
  });

  test("never empty: Meta refuses an empty parameter, and the first one at fault is named", () => {
    expect(cleanParams(["Ana", "   "], 2)).toEqual({
      ok: false,
      reason: "empty",
      index: 1,
    });
    expect(cleanParams(["​", "x"], 2)).toEqual({
      ok: false,
      reason: "empty",
      index: 0,
    });
  });

  test("a value that is not text is empty", () => {
    expect(cleanParams([42, "x"], 2)).toEqual({
      ok: false,
      reason: "empty",
      index: 0,
    });
  });

  test("a value over the limit is refused, never cut", () => {
    const long = "a".repeat(PARAM_MAX + 1);
    expect(cleanParams(["ok", long], 2)).toEqual({
      ok: false,
      reason: "too_long",
      index: 1,
    });
    const fits = "a".repeat(PARAM_MAX);
    expect(cleanParams([fits], 1)).toEqual({ ok: true, values: [fits] });
  });

  test("the limit counts characters, not UTF-16 units", () => {
    const emoji = "😀".repeat(PARAM_MAX);
    expect(cleanParams([emoji], 1)).toEqual({ ok: true, values: [emoji] });
  });
});

describe("the message as the client reads it", () => {
  test("the values go in, and the line breaks of the template stay", () => {
    expect(
      filledBody("Hola {{1}},\nte escribimos.\n{{2}}", ["Ana", "Un abrazo"]),
    ).toBe("Hola Ana,\nte escribimos.\nUn abrazo");
  });

  test("a value that looks like a placeholder is not expanded again", () => {
    expect(filledBody("Hola {{1}} {{2}}", ["{{2}}", "b"])).toBe("Hola {{2}} b");
  });

  test("`$&` and friends in a value stay as typed", () => {
    expect(filledBody("Hola {{1}}", ["$& $1"])).toBe("Hola $& $1");
  });
});
