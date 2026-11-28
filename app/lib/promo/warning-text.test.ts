import { describe, expect, test } from "bun:test";
import es from "../../../messages/es/dashboard.json";
import en from "../../../messages/en/dashboard.json";
import type { PromoWarning } from "./form-warnings";
import { warningText, type SayWarning } from "./warning-text";

/**
 * What each warning says, once, for the window's page and its card in Settings:
 * which key of `dashboard.settings.welcomeWindow` each one reads and with what
 * values, and that every one of them has its words in both languages.
 */

/** A translator that says what it was asked for, to hold the keys and the values. */
const spy: SayWarning = (key, values) =>
  values ? `${key} ${JSON.stringify(values)}` : key;
const name = (locale: "es" | "en") => (locale === "es" ? "Español" : "English");

const ALL: PromoWarning[] = [
  { kind: "couponUnknown", code: "A" },
  { kind: "couponProblem", code: "A", reason: "inactive" },
  { kind: "couponProblem", code: "A", reason: "not_started" },
  { kind: "couponProblem", code: "A", reason: "expired" },
  { kind: "couponProblem", code: "A", reason: "exhausted" },
  { kind: "languageIncomplete", locales: ["es", "en"] },
  { kind: "nothingToShow" },
  { kind: "noCoupon" },
  { kind: "notStarted" },
  { kind: "ended" },
];

describe("the words of each warning", () => {
  test("each reads its own key, with the coupon's code where it names one", () => {
    expect(warningText(ALL[0]!, spy, name)).toBe(
      'warnings.couponUnknown {"code":"A"}',
    );
    for (const reason of [
      "inactive",
      "not_started",
      "expired",
      "exhausted",
    ] as const) {
      expect(
        warningText({ kind: "couponProblem", code: "A", reason }, spy, name),
      ).toBe(`warnings.coupon.${reason} {"code":"A"}`);
    }
    expect(warningText({ kind: "nothingToShow" }, spy, name)).toBe(
      "warnings.nothingToShow",
    );
    expect(warningText({ kind: "noCoupon" }, spy, name)).toBe(
      "warnings.noCoupon",
    );
    expect(warningText({ kind: "notStarted" }, spy, name)).toBe(
      "warnings.notStarted",
    );
    expect(warningText({ kind: "ended" }, spy, name)).toBe("warnings.ended");
  });

  test("the languages are named in the reader's words and joined", () => {
    expect(
      warningText(
        { kind: "languageIncomplete", locales: ["en", "es"] },
        spy,
        name,
      ),
    ).toBe('warnings.languageIncomplete {"languages":"English, Español"}');
  });

  test("with the real copy, none of them comes out as its own key, in either language", () => {
    for (const [locale, messages] of [
      ["es", es],
      ["en", en],
    ] as const) {
      const tree = messages.settings.welcomeWindow as unknown as Record<
        string,
        unknown
      >;
      const say: SayWarning = (key, values) => {
        let node: unknown = tree;
        for (const part of key.split(".")) {
          node = (node as Record<string, unknown>)?.[part];
        }
        expect(typeof node).toBe("string");
        return String(node).replace(/\{(\w+)\}/g, (_m, k: string) =>
          String(values?.[k] ?? `{${k}}`),
        );
      };
      for (const warning of ALL) {
        const text = warningText(warning, say, () => name(locale));
        expect(text.trim()).not.toBe("");
        expect(text).not.toContain("{");
      }
    }
  });
});
