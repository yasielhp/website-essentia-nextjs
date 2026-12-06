import { describe, expect, test } from "bun:test";
import { checkPlainText } from "./plain-text";

const line = { max: 10, multiline: false } as const;
const lines = { max: 20, multiline: true } as const;

describe("checkPlainText", () => {
  test("a single-line text is trimmed and kept", () => {
    expect(checkPlainText("  hola  ", line)).toEqual({
      ok: true,
      text: "hola",
    });
  });

  test("a multiline text keeps its lines, tabs and spaces exactly, with the line endings of every system made `\\n`", () => {
    expect(checkPlainText("a\r\n  b\tc\rd", lines)).toEqual({
      ok: true,
      text: "a\n  b\tc\nd",
    });
  });

  test("a single-line field refuses a line break and a tab", () => {
    expect(checkPlainText("a\nb", line)).toEqual({
      ok: false,
      reason: "characters",
    });
    expect(checkPlainText("a\tb", line)).toEqual({
      ok: false,
      reason: "characters",
    });
  });

  test("NUL, escapes and the other control characters are refused everywhere", () => {
    for (const bad of [
      "a\u0000b",
      "a\u001bb",
      "a\u007fb",
      "a\u0085b",
      "a\u0008b",
    ]) {
      expect(checkPlainText(bad, lines)).toEqual({
        ok: false,
        reason: "characters",
      });
      expect(checkPlainText(bad, line)).toEqual({
        ok: false,
        reason: "characters",
      });
    }
  });

  test("a lone surrogate half is refused, a real emoji is not", () => {
    expect(checkPlainText("a\ud83dz", lines)).toEqual({
      ok: false,
      reason: "characters",
    });
    expect(checkPlainText("a\ude00z", lines)).toEqual({
      ok: false,
      reason: "characters",
    });
    expect(checkPlainText("hola 😀", lines)).toEqual({
      ok: true,
      text: "hola 😀",
    });
  });

  test("blank is empty, unless the field is optional", () => {
    expect(checkPlainText("  \n ", lines)).toEqual({
      ok: false,
      reason: "empty",
    });
    expect(checkPlainText("", line)).toEqual({ ok: false, reason: "empty" });
    expect(checkPlainText("  ", { ...line, required: false })).toEqual({
      ok: true,
      text: "",
    });
  });

  test("the limit counts characters as the database does, so an emoji is one", () => {
    expect(checkPlainText("😀".repeat(10), line)).toEqual({
      ok: true,
      text: "😀".repeat(10),
    });
    expect(checkPlainText("😀".repeat(11), line)).toEqual({
      ok: false,
      reason: "too_long",
    });
  });

  test("anything that is not a string is refused", () => {
    for (const value of [null, undefined, 3, {}, ["a"]]) {
      expect(checkPlainText(value, line)).toEqual({
        ok: false,
        reason: "characters",
      });
    }
  });

  test("markup is just text: nothing is escaped, stripped or refused for it", () => {
    expect(
      checkPlainText("<b>x</b> & ñ", { max: 20, multiline: false }),
    ).toEqual({
      ok: true,
      text: "<b>x</b> & ñ",
    });
  });
});
