import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  APPLIED_CODE_KEY,
  USED_CODE_KEY,
  clearAppliedCode,
  codeFromSearch,
  readAppliedCode,
  readUsedCode,
  rememberUsedCode,
  settleUsedCode,
  writeAppliedCode,
  type CodeStorage,
} from "./applied-code";

/** A storage in memory, like the browser's. */
function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const storage: CodeStorage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
  return { storage, data };
}

/** A storage that refuses everything, as a private window or blocked site data does. */
const throwing: CodeStorage = {
  getItem: () => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
  removeItem: () => {
    throw new Error("SecurityError");
  },
};

describe("keeping the code", () => {
  test("a code written is the code read, in the form the server stores it", () => {
    const { storage, data } = memory();
    expect(writeAppliedCode("bienvenida10", storage)).toBe(true);
    expect(data.get(APPLIED_CODE_KEY)).toBe("BIENVENIDA10");
    expect(readAppliedCode(storage)).toBe("BIENVENIDA10");
  });

  test("clearing forgets it", () => {
    const { storage } = memory({ [APPLIED_CODE_KEY]: "BIENVENIDA10" });
    clearAppliedCode(storage);
    expect(readAppliedCode(storage)).toBeNull();
  });

  test("its key is its own: not the booking's, which is wiped when the payment opens", () => {
    expect(APPLIED_CODE_KEY).not.toBe("essentia_booking:v1");
    const { storage, data } = memory({ "essentia_booking:v1": "{}" });
    writeAppliedCode("BIENVENIDA10", storage);
    // Wiping the booking's key leaves the coupon where it was.
    data.delete("essentia_booking:v1");
    expect(readAppliedCode(storage)).toBe("BIENVENIDA10");
  });

  test("what is not a code is not written", () => {
    const { storage, data } = memory();
    for (const bad of [
      "",
      "AB",
      "A B C",
      "x".repeat(33),
      "<b>HI</b>",
      "ÑANDÚ",
    ]) {
      expect(writeAppliedCode(bad, storage)).toBe(false);
    }
    expect(data.size).toBe(0);
  });
});

describe("what is found in the storage is the browser's, so it is checked", () => {
  test("anything that is not a code reads as no code", () => {
    for (const bad of [
      "",
      "  ",
      "AB",
      "has space",
      "<script>",
      "x".repeat(33),
      '{"code":"BIENVENIDA10"}',
    ]) {
      expect(readAppliedCode(memory({ [APPLIED_CODE_KEY]: bad }).storage)).toBe(
        null,
      );
    }
  });

  test("a lower-case or padded value is read as the code it spells", () => {
    expect(
      readAppliedCode(memory({ [APPLIED_CODE_KEY]: " bienvenida10 " }).storage),
    ).toBe("BIENVENIDA10");
  });

  test("an empty storage has no code", () => {
    expect(readAppliedCode(memory().storage)).toBeNull();
  });

  test("reading never writes", () => {
    const { storage, data } = memory({ [APPLIED_CODE_KEY]: "garbage value" });
    readAppliedCode(storage);
    expect(data.get(APPLIED_CODE_KEY)).toBe("garbage value");
  });
});

describe("a storage that cannot be used never breaks the form", () => {
  test("every access sits in a try: reading says no code, writing says it was not kept, clearing does nothing", () => {
    expect(readAppliedCode(throwing)).toBeNull();
    expect(writeAppliedCode("BIENVENIDA10", throwing)).toBe(false);
    expect(() => clearAppliedCode(throwing)).not.toThrow();
  });

  test("no storage at all (a server, a blocked browser) is the same", () => {
    expect(readAppliedCode(null)).toBeNull();
    expect(writeAppliedCode("BIENVENIDA10", null)).toBe(false);
    expect(() => clearAppliedCode(null)).not.toThrow();
  });

  test("the lookup of `localStorage` itself is guarded: the module's defaults do not throw where there is none", () => {
    // Bun has no `localStorage`; the default storage is "none", not a crash.
    expect(readAppliedCode()).toBeNull();
    expect(writeAppliedCode("BIENVENIDA10")).toBe(false);
    expect(() => clearAppliedCode()).not.toThrow();
  });

  test("the source touches `localStorage` only inside a try", () => {
    const source = readFileSync(
      join(import.meta.dir, "applied-code.ts"),
      "utf8",
    );
    const code = source.replace(/\/\*[\s\S]*?\*\//g, "");
    // The one place it is named is the guarded lookup.
    expect(code.match(/\blocalStorage\b/g)).toHaveLength(2);
    const start = code.indexOf("function browserStorage");
    const body = code.slice(start, code.indexOf("\n}\n", start));
    expect(body).toContain("try {");
    expect(body.indexOf("try {")).toBeLessThan(body.indexOf("localStorage"));
  });
});

describe("a coupon link", () => {
  test("`?cupon=CODE` gives the code, from a query string or from the search params", () => {
    expect(codeFromSearch("?cupon=BIENVENIDA10")).toBe("BIENVENIDA10");
    expect(codeFromSearch("cupon=BIENVENIDA10&service=wellness")).toBe(
      "BIENVENIDA10",
    );
    expect(
      codeFromSearch(new URLSearchParams("service=x&cupon=BIENVENIDA10")),
    ).toBe("BIENVENIDA10");
  });

  test("a lower-case link from a mail client still works", () => {
    expect(codeFromSearch("?cupon=bienvenida10")).toBe("BIENVENIDA10");
  });

  test("anything that is not a code is ignored as if the parameter were not there", () => {
    for (const bad of [
      "?cupon=",
      "?cupon=AB",
      "?cupon=" + "A".repeat(33),
      "?cupon=%3Cscript%3E",
      "?cupon=HELLO%20WORLD",
      "?cupon=ÑANDÚ",
      "?cupón=BIENVENIDA10",
      "?other=BIENVENIDA10",
      "",
    ]) {
      expect(codeFromSearch(bad)).toBeNull();
    }
    expect(codeFromSearch(null)).toBeNull();
    expect(codeFromSearch(undefined)).toBeNull();
  });

  test("with the parameter twice, the first one counts", () => {
    expect(codeFromSearch("?cupon=FIRST1&cupon=SECOND2")).toBe("FIRST1");
  });

  test("an object whose lookup throws is no code", () => {
    expect(
      codeFromSearch({
        get: () => {
          throw new Error("nope");
        },
      }),
    ).toBeNull();
  });
});

describe("the module is safe for the browser's side", () => {
  test("it imports only the pure rules: nothing that reaches the database or the server", () => {
    const source = readFileSync(
      join(import.meta.dir, "applied-code.ts"),
      "utf8",
    );
    const imports = [...source.matchAll(/from\s+["']([^"']+)["']/g)].map(
      (m) => m[1],
    );
    expect(imports).toEqual(["./rules"]);
  });

  test("and the rules it imports import nothing at run time", () => {
    const rules = readFileSync(join(import.meta.dir, "rules.ts"), "utf8");
    const real = [
      ...rules.matchAll(/^import\s+(?!type\b)[^;]*from\s+["']([^"']+)["']/gm),
    ];
    expect(real).toEqual([]);
  });
});

describe("the code a booking went to the bank with", () => {
  test("it is kept under its own key, apart from the code she holds, and in the form the server stores it", () => {
    expect(USED_CODE_KEY).toBe("essentia_coupon_used:v1");
    expect(USED_CODE_KEY).not.toBe(APPLIED_CODE_KEY);
    const { storage, data } = memory({ [APPLIED_CODE_KEY]: "OTHER12" });
    expect(rememberUsedCode("bienvenida10", storage)).toBe(true);
    expect(data.get(USED_CODE_KEY)).toBe("BIENVENIDA10");
    expect(readUsedCode(storage)).toBe("BIENVENIDA10");
    // The code she holds is not touched by noting another as used.
    expect(readAppliedCode(storage)).toBe("OTHER12");
  });

  test("what is not a code is not noted; what is found is checked", () => {
    const { storage, data } = memory();
    for (const bad of ["", "AB", "A B C", "x".repeat(33), "<b>HI</b>"]) {
      expect(rememberUsedCode(bad, storage)).toBe(false);
    }
    expect(data.size).toBe(0);
    expect(
      readUsedCode(memory({ [USED_CODE_KEY]: "garbage value" }).storage),
    ).toBeNull();
  });

  test("a storage that cannot be used never breaks the form", () => {
    expect(rememberUsedCode("BIENVENIDA10", throwing)).toBe(false);
    expect(readUsedCode(throwing)).toBeNull();
    expect(() => settleUsedCode(throwing)).not.toThrow();
    expect(settleUsedCode(throwing)).toBe("none");
    expect(rememberUsedCode("BIENVENIDA10", null)).toBe(false);
    expect(readUsedCode(null)).toBeNull();
    expect(settleUsedCode(null)).toBe("none");
    // The defaults (no `localStorage` in Bun) are "none", not a crash.
    expect(rememberUsedCode("BIENVENIDA10")).toBe(false);
    expect(readUsedCode()).toBeNull();
    expect(settleUsedCode()).toBe("none");
  });
});

describe("paying a booking forgets the coupon it used, and only that one", () => {
  test("she holds the code the booking used: it is forgotten, and so is the note of it", () => {
    const { storage, data } = memory({
      [APPLIED_CODE_KEY]: "BIENVENIDA10",
      [USED_CODE_KEY]: "BIENVENIDA10",
    });
    expect(settleUsedCode(storage)).toBe("cleared");
    expect(data.has(APPLIED_CODE_KEY)).toBe(false);
    expect(data.has(USED_CODE_KEY)).toBe(false);
  });

  test("she holds ANOTHER code (one refused for this treatment, one the online discount beat): it stays hers, and the note of the used one goes", () => {
    const { storage, data } = memory({
      [APPLIED_CODE_KEY]: "KEPT-FOR-LATER",
      [USED_CODE_KEY]: "BIENVENIDA10",
    });
    expect(settleUsedCode(storage)).toBe("kept");
    expect(data.get(APPLIED_CODE_KEY)).toBe("KEPT-FOR-LATER");
    expect(data.has(USED_CODE_KEY)).toBe(false);
  });

  test("nothing noted as used: nothing is forgotten, however it came to be held", () => {
    const { storage, data } = memory({ [APPLIED_CODE_KEY]: "BIENVENIDA10" });
    expect(settleUsedCode(storage)).toBe("none");
    expect(data.get(APPLIED_CODE_KEY)).toBe("BIENVENIDA10");
  });

  test("a code used and no longer held leaves nothing behind", () => {
    const { storage, data } = memory({ [USED_CODE_KEY]: "BIENVENIDA10" });
    expect(settleUsedCode(storage)).toBe("kept");
    expect(data.size).toBe(0);
  });

  test("a second visit to the confirmation page forgets nothing more", () => {
    const { storage, data } = memory({
      [APPLIED_CODE_KEY]: "BIENVENIDA10",
      [USED_CODE_KEY]: "BIENVENIDA10",
    });
    settleUsedCode(storage);
    // A new code applied later survives a reload of the old confirmation page.
    data.set(APPLIED_CODE_KEY, "NEXT-ONE");
    expect(settleUsedCode(storage)).toBe("none");
    expect(data.get(APPLIED_CODE_KEY)).toBe("NEXT-ONE");
  });
});
