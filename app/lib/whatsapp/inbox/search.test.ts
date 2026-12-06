import { describe, expect, test } from "bun:test";
import { accentPattern, parseSearch } from "./search";

describe("what is typed in the search box", () => {
  test("words are folded, split and given an accent-blind pattern each", () => {
    const search = parseSearch("María  Pérez")!;
    expect(search.terms).toEqual(["maria", "perez"]);
    expect(new RegExp(search.patterns[0]!, "i").test("María")).toBe(true);
    expect(new RegExp(search.patterns[0]!, "i").test("MARIA")).toBe(true);
    expect(new RegExp(search.patterns[1]!, "i").test("Pérez")).toBe(true);
    expect(new RegExp(search.patterns[1]!, "i").test("Peres")).toBe(false);
  });

  test("the phrase matches the words together, in order, with any blanks between", () => {
    const phrase = new RegExp(parseSearch("maria perez")!.phrase, "i");
    expect(phrase.test("María   Pérez WA")).toBe(true);
    expect(phrase.test("Pérez María")).toBe(false);
  });

  test("a number is its digits, however it is written, once there are enough", () => {
    expect(parseSearch("+34 600 11 22")!.digits).toBe("346001122");
    expect(parseSearch("600")!.digits).toBe("600");
    expect(parseSearch("60")).toBeNull();
  });

  test("a word of one letter is no search, and neither is nothing", () => {
    for (const text of [
      "a",
      "  ",
      "",
      "% _ \\",
      "(,)",
      "+",
      "-",
      "e e",
      null,
      5,
    ]) {
      expect(parseSearch(text)).toBeNull();
    }
  });

  test("at most three words are used", () => {
    expect(parseSearch("uno dos tres cuatro cinco")!.terms).toEqual([
      "uno",
      "dos",
      "tres",
    ]);
  });

  test("wildcards, backslashes, commas, parentheses and quotes are separators, never syntax", () => {
    const hostile = [
      "ana),id.not.is.null,and(id.eq.x",
      "ana%",
      "a_a",
      "ana\\",
      "ana' or '1'='1",
    ];
    for (const text of hostile) {
      const search = parseSearch(text);
      if (!search) continue;
      for (const part of [...search.patterns, search.phrase]) {
        // What reaches the database is letters, our own classes and escapes.
        expect(part).not.toMatch(/[%_,()]/);
        expect(() => new RegExp(part, "i")).not.toThrow();
      }
    }
  });

  test("a mark that is special in a pattern is escaped, so it only matches itself", () => {
    expect(accentPattern("a.b")).toBe("[aáàäâã]\\.b");
    expect(new RegExp(accentPattern("a.b"), "i").test("axb")).toBe(false);
    expect(new RegExp(accentPattern("a.b"), "i").test("a.b")).toBe(true);
    expect(new RegExp(accentPattern("o'neil"), "i").test("O'Neil")).toBe(true);
  });

  test("ñ is found by n, and ç by c", () => {
    expect(new RegExp(accentPattern("nunez"), "i").test("Núñez")).toBe(true);
    expect(new RegExp(accentPattern("garcia"), "i").test("García")).toBe(true);
  });
});
