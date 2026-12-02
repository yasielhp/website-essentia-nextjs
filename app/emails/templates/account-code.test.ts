import { describe, expect, test } from "bun:test";
import {
  RESET_CODE_SUBJECT,
  VERIFY_CODE_SUBJECT,
  passwordResetCodeEmail,
  verificationCodeEmail,
} from "./account-code";

describe("account code emails", () => {
  for (const [label, build] of [
    ["reset", passwordResetCodeEmail],
    ["verification", verificationCodeEmail],
  ] as const) {
    for (const locale of ["es", "en"] as const) {
      test(`${label} (${locale}) carries the code, no link and no promise about its lifetime`, () => {
        const html = build({ name: "Ana", code: "493021", locale });
        expect(html).toContain("493021");
        expect(html).toContain(`lang="${locale}"`);
        // No link of its own: the logo is an <img>, the only anchors would be ours.
        expect(html).not.toMatch(/<a\s/i);
        expect(html).not.toMatch(/\b\d+\s*(minutes|minutos|hours|horas)\b/i);
      });
    }

    test(`${label} escapes the name`, () => {
      const html = build({ name: '<img src=x onerror="a">', code: "123456" });
      expect(html).not.toContain("<img src=x");
      expect(html).toContain("&lt;img");
    });

    test(`${label} greets nobody by name when there is none`, () => {
      expect(build({ name: "", code: "123456", locale: "es" })).toContain(
        "Hola.",
      );
      expect(build({ name: "", code: "123456", locale: "en" })).toContain(
        "Hello.",
      );
    });
  }

  test("each email has a subject in both languages", () => {
    for (const subject of [RESET_CODE_SUBJECT, VERIFY_CODE_SUBJECT]) {
      expect(subject.es.length).toBeGreaterThan(10);
      expect(subject.en.length).toBeGreaterThan(10);
      expect(subject.es).not.toBe(subject.en);
    }
  });
});
