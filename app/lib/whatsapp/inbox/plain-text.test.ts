import { describe, expect, test } from "bun:test";
import { cleanBody, cleanLine, scrub } from "@/lib/whatsapp/inbox/plain-text";

/** Characters built by number: a control character in the source would hide. */
const chars = (...codes: number[]) => String.fromCodePoint(...codes);
const NUL = chars(0);
const BELL = chars(7);
const ESC = chars(0x1b);
const DEL = chars(0x7f);
const C1 = chars(0x85);
const LRO = chars(0x202d);
const RLE = chars(0x202b);
const ISOLATE = chars(0x2066);
const ZWSP = chars(0x200b);
const BOM = chars(0xfeff);
const LRM = chars(0x200e);
const ZWJ = chars(0x200d);
const LS = chars(0x2028);
const PS = chars(0x2029);
const NBSP = chars(0xa0);
const HIGH = chars(0xd83d);
const LOW = chars(0xde00);
const REPLACEMENT = chars(0xfffd);

/** True when `text` holds a surrogate with no partner: what Postgres' JSON refuses. */
function hasLoneSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i += 1;
      else return true;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return true;
    }
  }
  return false;
}

describe("what is removed outright", () => {
  test("NUL, which Postgres refuses in text and in jsonb, and the other control characters", () => {
    expect(cleanBody(`a${NUL}b${BELL}c${ESC}d${DEL}e${C1}f`, 100)).toBe(
      "abcdef",
    );
  });

  test("direction overrides and isolates, and the invisible spacers", () => {
    expect(cleanLine(`pay${LRO}al${RLE}${ISOLATE}${ZWSP}${BOM}`, 100)).toBe(
      "payal",
    );
  });

  test("but keeps what writing needs: the direction MARKS and the joiner of an emoji", () => {
    expect(cleanLine(`a${LRM}b`, 100)).toBe(`a${LRM}b`);
    const family = `${chars(0x1f469)}${ZWJ}${chars(0x1f467)}`;
    expect(cleanLine(family, 100)).toBe(family);
  });

  test("a name made only of invisible characters is nothing", () => {
    expect(cleanLine(`${ZWSP}${BOM}${NBSP} `, 100)).toBeNull();
  });
});

describe("lone surrogates", () => {
  test("are replaced, wherever they stand, so the JSON that carries them stays valid", () => {
    for (const text of [
      `${HIGH}`,
      `${LOW}`,
      `a${HIGH}b`,
      `a${LOW}b`,
      `${LOW}${HIGH}`,
    ]) {
      const result = cleanBody(text, 100) ?? "";
      expect(hasLoneSurrogate(result)).toBe(false);
      expect(() => JSON.stringify(result)).not.toThrow();
    }
    expect(cleanBody(`a${HIGH}b`, 100)).toBe(`a${REPLACEMENT}b`);
  });

  test("a real pair is left alone", () => {
    expect(cleanBody(`${HIGH}${LOW}`, 100)).toBe(`${HIGH}${LOW}`);
  });

  test("the cap counts code points and never cuts an emoji in two", () => {
    const smiles = chars(0x1f600).repeat(10);
    const cut = cleanLine(smiles, 3) ?? "";
    expect(Array.from(cut)).toHaveLength(3);
    expect(hasLoneSurrogate(cut)).toBe(false);
    expect(cut.length).toBe(6);
  });

  test("a huge string is cut before it is read, and what is left is still sound", () => {
    // The first look is at a bounded prefix, which can end inside a pair.
    const huge = `${"a".repeat(3)}${chars(0x1f600).repeat(50_000)}`;
    const cut = cleanBody(huge, 5) ?? "";
    expect(Array.from(cut)).toHaveLength(5);
    expect(hasLoneSurrogate(cut)).toBe(false);
    const unbroken = scrub("x".repeat(100_000), { max: 10, multiline: false });
    expect(unbroken).toEqual({ text: "x".repeat(10), truncated: true });
  });
});

describe("line breaks and spaces", () => {
  test("a line keeps one space between words and none at the ends", () => {
    expect(cleanLine(`  hola \t\n  que   tal ${NBSP}`, 100)).toBe(
      "hola que tal",
    );
    expect(cleanLine(`a${LS}b${PS}c`, 100)).toBe("a b c");
  });

  test("a body keeps its line breaks, in one form, and no more than three in a row", () => {
    expect(cleanBody("uno\r\ndos\rtres\ncuatro", 100)).toBe(
      "uno\ndos\ntres\ncuatro",
    );
    expect(cleanBody(`uno${LS}dos`, 100)).toBe("uno\ndos");
    expect(cleanBody("a\n\n\n\n\n\nb", 100)).toBe("a\n\n\nb");
    expect(cleanBody("\n\n  hola  \n\n", 100)).toBe("hola");
    expect(cleanBody("a  \n  b", 100)).toBe("a\nb");
  });

  test("a tab inside a body is a space", () => {
    expect(cleanBody("a\tb", 100)).toBe("a b");
  });
});

describe("what is not text", () => {
  test("anything but a string, and an empty one, is nothing", () => {
    for (const value of [
      undefined,
      null,
      0,
      12,
      true,
      {},
      [],
      ["a"],
      () => "a",
      "",
      "   ",
      "\n\n",
    ]) {
      expect(cleanLine(value, 10)).toBeNull();
      expect(cleanBody(value, 10)).toBeNull();
    }
  });

  test("scrub reports a cut", () => {
    expect(scrub("abcdef", { max: 3, multiline: false })).toEqual({
      text: "abc",
      truncated: true,
    });
    expect(scrub("abc", { max: 3, multiline: false })).toEqual({
      text: "abc",
      truncated: false,
    });
  });
});
